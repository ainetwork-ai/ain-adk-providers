import type {
	ChatCompletionAssistantMessageParam,
	ChatCompletionMessageParam,
	ChatCompletionTool,
} from "openai/resources";
import type {
	Response,
	ResponseReasoningItem,
} from "openai/resources/responses/responses";
import {
	attachPendingTurn,
	toFetchResponse,
	toResponsesInput,
	toResponsesTools,
} from "../responses-convert";

const rs1: ResponseReasoningItem = {
	id: "rs_1",
	type: "reasoning",
	summary: [],
	encrypted_content: "ENC_1",
};
const rs2: ResponseReasoningItem = {
	id: "rs_2",
	type: "reasoning",
	summary: [],
	encrypted_content: "ENC_2",
};

function toolTurn(
	content: string | null,
	ids: string[] = ["call_1"],
): ChatCompletionAssistantMessageParam {
	return {
		role: "assistant",
		content,
		tool_calls: ids.map((id) => ({
			id,
			type: "function" as const,
			function: { name: "q", arguments: `{"id":"${id}"}` },
		})),
	};
}

function resp(output: unknown[]): Response {
	return { output } as unknown as Response;
}

function message(text: string) {
	return {
		type: "message",
		role: "assistant",
		id: "msg_1",
		status: "completed",
		content: [{ type: "output_text", text, annotations: [] }],
	};
}

function fc(name: string, args: string, callId = "call_1") {
	return {
		type: "function_call",
		id: `fc_${callId}`,
		call_id: callId,
		name,
		arguments: args,
	};
}

describe("toResponsesInput", () => {
	it("passes system, developer and user strings through", () => {
		const messages: ChatCompletionMessageParam[] = [
			{ role: "system", content: "s" },
			{ role: "developer", content: "d" },
			{ role: "user", content: "u" },
		];
		expect(toResponsesInput(messages)).toEqual([
			{ role: "system", content: "s" },
			{ role: "developer", content: "d" },
			{ role: "user", content: "u" },
		]);
	});

	function fcOut(callId: string) {
		return {
			type: "function_call" as const,
			id: `fc_${callId}`,
			call_id: callId,
			name: "q",
			arguments: `{"id":"${callId}"}`,
			status: "completed" as const,
		};
	}

	const outMessage = {
		type: "message" as const,
		id: "msg_1",
		role: "assistant" as const,
		status: "completed" as const,
		content: [{ type: "output_text" as const, text: "t", annotations: [] }],
	};

	it("replays the attached turn's output items as-is, in order", () => {
		const msg = toolTurn("t", ["call_1", "call_2"]);
		const items = [rs1, outMessage, fcOut("call_1"), rs2, fcOut("call_2")];
		attachPendingTurn(msg, { items });
		expect(toResponsesInput([msg])).toEqual(items);
	});

	it("rebuilds without ids or reasoning when the attached turn does not match the calls", () => {
		const msg = toolTurn("t", ["call_1", "call_2"]);
		attachPendingTurn(msg, { items: [rs1, fcOut("call_1")] });
		expect(toResponsesInput([msg])).toEqual([
			{ role: "assistant", content: "t" },
			{
				type: "function_call",
				call_id: "call_1",
				name: "q",
				arguments: '{"id":"call_1"}',
			},
			{
				type: "function_call",
				call_id: "call_2",
				name: "q",
				arguments: '{"id":"call_2"}',
			},
		]);
	});

	it("omits the assistant text item when a tool turn has no text", () => {
		const input = toResponsesInput([toolTurn(null), toolTurn("")]);
		expect(input.every((i) => !("role" in i))).toBe(true);
	});

	it("omits function_call id when nothing is attached", () => {
		const [item] = toResponsesInput([toolTurn(null)]);
		expect(item).toEqual({
			type: "function_call",
			call_id: "call_1",
			name: "q",
			arguments: '{"id":"call_1"}',
		});
		expect("id" in item).toBe(false);
	});

	it("maps plain assistant text and drops an empty one", () => {
		expect(
			toResponsesInput([
				{ role: "assistant", content: "a" },
				{ role: "assistant", content: null },
			]),
		).toEqual([{ role: "assistant", content: "a" }]);
	});

	it("maps tool messages to function_call_output", () => {
		expect(
			toResponsesInput([
				{ role: "tool", tool_call_id: "call_1", content: "result" },
			]),
		).toEqual([
			{ type: "function_call_output", call_id: "call_1", output: "result" },
		]);
	});

	it("joins text parts and rejects other parts", () => {
		expect(
			toResponsesInput([
				{
					role: "user",
					content: [
						{ type: "text", text: "a" },
						{ type: "text", text: "b" },
					],
				},
				{
					role: "tool",
					tool_call_id: "call_1",
					content: [{ type: "text", text: "r" }],
				},
			]),
		).toEqual([
			{ role: "user", content: "a\nb" },
			{ type: "function_call_output", call_id: "call_1", output: "r" },
		]);
		expect(() =>
			toResponsesInput([
				{
					role: "user",
					content: [{ type: "image_url", image_url: { url: "https://x" } }],
				},
			]),
		).toThrow(/unsupported content part: image_url/);
	});

	it("rejects deprecated function role messages", () => {
		expect(() =>
			toResponsesInput([
				{ role: "function", name: "f", content: "x" },
			] as ChatCompletionMessageParam[]),
		).toThrow(/unsupported message role: function/);
	});

	it("keeps the attached turn out of JSON, keys and spread copies", () => {
		const msg = toolTurn("t");
		attachPendingTurn(msg, { items: [rs1, fcOut("call_1")] });
		expect(JSON.stringify(msg)).not.toContain("ENC_1");
		expect(Object.keys(msg)).toEqual(["role", "content", "tool_calls"]);
		const copy = { ...msg };
		expect(toResponsesInput([copy])[0]).toEqual({
			role: "assistant",
			content: "t",
		});
	});
});

describe("toResponsesTools", () => {
	it("defaults strict to false and keeps strict true", () => {
		const tools: ChatCompletionTool[] = [
			{
				type: "function",
				function: {
					name: "a",
					description: "da",
					parameters: { type: "object" },
				},
			},
			{
				type: "function",
				function: { name: "b", parameters: { type: "object" }, strict: true },
			},
			{ type: "function", function: { name: "c" } },
		];
		expect(toResponsesTools(tools)).toEqual([
			{
				type: "function",
				name: "a",
				description: "da",
				parameters: { type: "object" },
				strict: false,
			},
			{
				type: "function",
				name: "b",
				parameters: { type: "object" },
				strict: true,
			},
			{ type: "function", name: "c", parameters: null, strict: false },
		]);
	});

	it("rejects non-function tools", () => {
		expect(() =>
			toResponsesTools([
				{ type: "custom", custom: { name: "x" } },
			] as ChatCompletionTool[]),
		).toThrow(/unsupported tool type: custom/);
	});
});

describe("toFetchResponse", () => {
	it("keeps 0.8.10 shapes", () => {
		expect(toFetchResponse(resp([fc("q", "{bad")]))).toEqual({
			content: undefined,
			toolCalls: [{ name: "q", arguments: { __raw: "{bad" } }],
		});
		const textOnly = toFetchResponse(resp([message("hi")]));
		expect(textOnly).toEqual({ content: "hi", toolCalls: undefined });
	});

	it("parses tool arguments and skips reasoning items", () => {
		expect(
			toFetchResponse(
				resp([rs1, message("t"), fc("q", '{"a":1}'), fc("r", "{}", "call_2")]),
			),
		).toEqual({
			content: "t",
			toolCalls: [
				{ name: "q", arguments: { a: 1 } },
				{ name: "r", arguments: {} },
			],
		});
	});

	it("treats empty text as undefined", () => {
		expect(toFetchResponse(resp([message("")])).content).toBeUndefined();
	});
});
