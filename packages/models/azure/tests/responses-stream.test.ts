import type {
	AssembledToolCall,
	LLMStream,
	StreamChunk,
} from "@ainetwork/adk/types/stream";
import { loggers } from "@ainetwork/adk/utils/logger";
import type {
	ResponseReasoningItem,
	ResponseStreamEvent,
} from "openai/resources/responses/responses";
import type { PendingToolTurn } from "../responses-convert";
import { createResponsesStreamAdapter } from "../responses-stream";

const rs1: ResponseReasoningItem = {
	id: "rs_1",
	type: "reasoning",
	summary: [],
	encrypted_content: "ENC_1",
};

type Ev = Record<string, unknown>;

async function* events(list: Ev[]): AsyncIterable<ResponseStreamEvent> {
	for (const e of list) yield e as unknown as ResponseStreamEvent;
}

const fcItem = (outputIndex: number, n: number, args = "") => ({
	outputIndex,
	item: {
		type: "function_call",
		id: `fc_${n}`,
		call_id: `call_${n}`,
		name: `tool_${n}`,
		arguments: args,
	},
});

const added = (outputIndex: number, item: unknown): Ev => ({
	type: "response.output_item.added",
	output_index: outputIndex,
	item,
});
const done = (outputIndex: number, item: unknown): Ev => ({
	type: "response.output_item.done",
	output_index: outputIndex,
	item,
});
const argsDelta = (outputIndex: number, itemId: string, delta: string): Ev => ({
	type: "response.function_call_arguments.delta",
	output_index: outputIndex,
	item_id: itemId,
	delta,
});
const textDelta = (delta: string): Ev => ({
	type: "response.output_text.delta",
	delta,
});
const completed: Ev = { type: "response.completed", response: { output: [] } };

/** Mirrors core assembly (ain-adk tool-calling.service.ts:81-104). */
async function assemble(stream: LLMStream) {
	const toolCalls: AssembledToolCall[] = [];
	const chunks: StreamChunk[] = [];
	let content = "";
	for await (const chunk of stream) {
		chunks.push(chunk);
		const delta = chunk.delta;
		if (delta?.tool_calls) {
			for (const { index, id, function: func } of delta.tool_calls) {
				toolCalls[index] ??= {
					id: "",
					type: "function",
					function: { name: "", arguments: "" },
				};
				if (id) toolCalls[index].id = id;
				if (func?.name) toolCalls[index].function.name = func.name;
				if (func?.arguments)
					toolCalls[index].function.arguments += func.arguments;
			}
		} else if (delta?.content) {
			content += delta.content;
		}
	}
	return { content, toolCalls, chunks };
}

function twoCallStream(): Ev[] {
	const a = fcItem(1, 1);
	const b = fcItem(2, 2);
	return [
		added(0, { ...rs1, encrypted_content: null }),
		done(0, rs1),
		added(a.outputIndex, a.item),
		argsDelta(1, "fc_1", '{"x":'),
		argsDelta(1, "fc_1", "1}"),
		done(a.outputIndex, { ...a.item, arguments: '{"x":1}' }),
		added(b.outputIndex, b.item),
		argsDelta(2, "fc_2", "{}"),
		done(b.outputIndex, { ...b.item, arguments: "{}" }),
		completed,
	];
}

let onToolTurn: jest.Mock<void, [PendingToolTurn]>;

beforeEach(() => {
	onToolTurn = jest.fn();
});

afterEach(() => {
	jest.restoreAllMocks();
});

describe("createResponsesStreamAdapter", () => {
	it("streams text only", async () => {
		const out = await assemble(
			createResponsesStreamAdapter(
				events([textDelta("a"), textDelta("b"), completed]),
				"m",
				onToolTurn,
			),
		);
		expect(out.content).toBe("ab");
		expect(out.toolCalls).toHaveLength(0);
		expect(out.chunks.at(-1)?.finish_reason).toBe("stop");
		expect(onToolTurn).not.toHaveBeenCalled();
	});

	it("dense indexes calls after a reasoning item", async () => {
		const out = await assemble(
			createResponsesStreamAdapter(events(twoCallStream()), "m", onToolTurn),
		);
		expect(out.toolCalls).toEqual([
			{
				id: "call_1",
				type: "function",
				function: { name: "tool_1", arguments: '{"x":1}' },
			},
			{
				id: "call_2",
				type: "function",
				function: { name: "tool_2", arguments: "{}" },
			},
		]);
		expect(Object.keys(out.toolCalls)).toEqual(["0", "1"]);
		expect(out.chunks.at(-1)?.finish_reason).toBe("tool_calls");
	});

	it("takes arguments that only arrive in output_item.done", async () => {
		const a = fcItem(0, 1);
		const out = await assemble(
			createResponsesStreamAdapter(
				events([
					added(0, a.item),
					done(0, { ...a.item, arguments: '{"a":1}' }),
					completed,
				]),
				"m",
				onToolTurn,
			),
		);
		expect(out.toolCalls[0].function.arguments).toBe('{"a":1}');
	});

	it("does not duplicate arguments sent as deltas and again in done", async () => {
		const a = fcItem(0, 1);
		const out = await assemble(
			createResponsesStreamAdapter(
				events([
					added(0, a.item),
					argsDelta(0, "fc_1", '{"a"'),
					done(0, { ...a.item, arguments: '{"a":1}' }),
					completed,
				]),
				"m",
				onToolTurn,
			),
		);
		expect(out.toolCalls[0].function.arguments).toBe('{"a":1}');
	});

	it("handles a function_call that only appears in output_item.done", async () => {
		const a = fcItem(3, 1, '{"z":2}');
		const out = await assemble(
			createResponsesStreamAdapter(
				events([done(3, a.item), completed]),
				"m",
				onToolTurn,
			),
		);
		expect(out.toolCalls).toEqual([
			{
				id: "call_1",
				type: "function",
				function: { name: "tool_1", arguments: '{"z":2}' },
			},
		]);
	});

	it("keeps text and tool calls apart in one turn", async () => {
		const a = fcItem(1, 1, "{}");
		const out = await assemble(
			createResponsesStreamAdapter(
				events([textDelta("t"), added(1, a.item), done(1, a.item), completed]),
				"m",
				onToolTurn,
			),
		);
		expect(out.content).toBe("t");
		expect(out.toolCalls).toHaveLength(1);
	});

	it("throws on response.failed", async () => {
		const a = fcItem(0, 1, "{}");
		const failed: Ev = {
			type: "response.failed",
			response: { error: { code: "server_error", message: "boom" } },
		};
		await expect(
			assemble(
				createResponsesStreamAdapter(
					events([added(0, a.item), done(0, a.item), failed]),
					"m",
					onToolTurn,
				),
			),
		).rejects.toThrow(/server_error: boom/);
		expect(onToolTurn).not.toHaveBeenCalled();
	});

	it("throws on error event", async () => {
		const error: Ev = {
			type: "error",
			code: "rate_limit_exceeded",
			message: "slow down",
			param: null,
		};
		await expect(
			assemble(
				createResponsesStreamAdapter(
					events([textDelta("a"), error]),
					"m",
					onToolTurn,
				),
			),
		).rejects.toThrow(/rate_limit_exceeded: slow down/);
	});

	it("ends incomplete without throwing", async () => {
		const warn = jest.spyOn(loggers.model, "warn").mockImplementation();
		const incomplete: Ev = {
			type: "response.incomplete",
			response: { incomplete_details: { reason: "max_output_tokens" } },
		};
		const out = await assemble(
			createResponsesStreamAdapter(
				events([textDelta("a"), incomplete]),
				"m",
				onToolTurn,
			),
		);
		expect(out.content).toBe("a");
		expect(out.chunks.at(-1)?.finish_reason).toBe("length");
		expect(warn).toHaveBeenCalled();
	});

	it("hands the turn's output items to onToolTurn once after drain", async () => {
		const stream = createResponsesStreamAdapter(
			events(twoCallStream()),
			"m",
			onToolTurn,
		);
		const it = stream[Symbol.asyncIterator]();
		let last: IteratorResult<StreamChunk>;
		do {
			last = await it.next();
			if (!last.done) expect(onToolTurn).not.toHaveBeenCalled();
		} while (!last.done);
		expect(onToolTurn).toHaveBeenCalledTimes(1);
		expect(onToolTurn).toHaveBeenCalledWith({
			items: [
				rs1,
				{ ...fcItem(1, 1).item, arguments: '{"x":1}' },
				{ ...fcItem(2, 2).item, arguments: "{}" },
			],
		});
	});

	it("keeps interleaved reasoning, message and calls in output order", async () => {
		const rs2 = { ...rs1, id: "rs_2", encrypted_content: "ENC_2" };
		const msg = {
			type: "message",
			id: "msg_1",
			role: "assistant",
			status: "completed",
			content: [{ type: "output_text", text: "t", annotations: [] }],
		};
		const a = fcItem(2, 1, "{}");
		const b = fcItem(4, 2, "{}");
		await assemble(
			createResponsesStreamAdapter(
				events([
					done(0, rs1),
					textDelta("t"),
					done(1, msg),
					added(2, a.item),
					done(2, a.item),
					done(3, rs2),
					added(4, b.item),
					done(4, b.item),
					completed,
				]),
				"m",
				onToolTurn,
			),
		);
		expect(onToolTurn).toHaveBeenCalledWith({
			items: [rs1, msg, a.item, rs2, b.item],
		});
	});
});
