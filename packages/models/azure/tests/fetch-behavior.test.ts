import { loggers } from "@ainetwork/adk/utils/logger";
import type { ChatCompletionMessageParam } from "openai/resources";
import { AzureOpenAI } from "../index";

const mockCreate = jest.fn();
const mockResponsesCreate = jest.fn();

jest.mock("openai", () => ({
	AzureOpenAI: jest.fn().mockImplementation(() => ({
		chat: { completions: { create: mockCreate } },
		responses: { create: mockResponsesCreate },
	})),
}));

const MockedClient = jest.requireMock("openai").AzureOpenAI as jest.Mock;

function makeProvider(extra?: {
	timeout?: number;
	maxRetries?: number;
}): AzureOpenAI {
	return new AzureOpenAI({
		endpoint: "https://example.azure.test",
		apiKey: "test-key",
		apiVersion: "2024-10-21",
		modelName: "gpt-test",
		...extra,
	});
}

function textResponse(content: string | null) {
	return { choices: [{ message: { content } }] };
}

async function* fakeStream() {
	yield {
		id: "c1",
		model: "gpt-test",
		choices: [
			{ delta: { role: "assistant", content: "hi" }, finish_reason: null },
		],
	};
	yield {
		id: "c1",
		model: "gpt-test",
		choices: [{ delta: {}, finish_reason: "stop" }],
	};
}

const userMessages: ChatCompletionMessageParam[] = [
	{ role: "user", content: "hello" },
];

beforeEach(() => {
	mockCreate.mockReset();
	mockResponsesCreate.mockReset();
	MockedClient.mockClear();
});

describe("AzureOpenAI client configuration", () => {
	it("passes default timeout (120000ms) and maxRetries (1) to the client", () => {
		makeProvider();
		expect(MockedClient).toHaveBeenCalledWith(
			expect.objectContaining({ timeout: 120_000, maxRetries: 1 }),
		);
	});

	it("honors configured timeout and maxRetries", () => {
		makeProvider({ timeout: 5_000, maxRetries: 3 });
		expect(MockedClient).toHaveBeenCalledWith(
			expect.objectContaining({ timeout: 5_000, maxRetries: 3 }),
		);
	});
});

describe("AzureOpenAI empty-tools guard", () => {
	it("omits tools/tool_choice on the non-streaming path when functions are empty", async () => {
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = makeProvider();

		await provider.fetchWithContextMessage(userMessages, []);

		expect(mockCreate).toHaveBeenCalledTimes(1);
		const payload = mockCreate.mock.calls[0][0];
		expect(payload).not.toHaveProperty("tools");
		expect(payload).not.toHaveProperty("tool_choice");
	});

	it("omits tools/tool_choice on the streaming path when functions are empty", async () => {
		mockCreate.mockResolvedValue(fakeStream());
		const provider = makeProvider();

		await provider.fetchStreamWithContextMessage(userMessages, []);

		const payload = mockCreate.mock.calls[0][0];
		expect(payload).not.toHaveProperty("tools");
		expect(payload).not.toHaveProperty("tool_choice");
		expect(payload.stream).toBe(true);
	});

	it("still sends tools/tool_choice on the streaming path when functions exist", async () => {
		mockCreate.mockResolvedValue(fakeStream());
		const provider = makeProvider();
		const tools = provider.convertToolsToFunctions([
			{ toolName: "t1", description: "d", inputSchema: { type: "object" } },
			// biome-ignore lint/suspicious/noExplicitAny: minimal test fixture
		] as any);

		await provider.fetchStreamWithContextMessage(userMessages, tools);

		const payload = mockCreate.mock.calls[0][0];
		expect(payload.tools).toHaveLength(1);
		expect(payload.tool_choice).toBe("auto");
	});
});

describe("AzureOpenAI tool-call argument parsing", () => {
	it("forwards malformed tool-call JSON as {__raw} instead of throwing", async () => {
		mockCreate.mockResolvedValue({
			choices: [
				{
					message: {
						content: null,
						tool_calls: [
							{
								id: "call_1",
								type: "function",
								function: { name: "search", arguments: "{not json" },
							},
						],
					},
				},
			],
		});
		const provider = makeProvider();
		const tools = provider.convertToolsToFunctions([
			{ toolName: "search", description: "d", inputSchema: { type: "object" } },
			// biome-ignore lint/suspicious/noExplicitAny: minimal test fixture
		] as any);

		const result = await provider.fetchWithContextMessage(userMessages, tools);

		expect(result.toolCalls).toEqual([
			{ name: "search", arguments: { __raw: "{not json" } },
		]);
	});
});

describe("AzureOpenAI options forwarding", () => {
	it("forwards ModelFetchOptions when falling back to fetch on empty functions", async () => {
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = makeProvider();

		await provider.fetchWithContextMessage(userMessages, [], {
			reasoning: "low",
			verbosity: "high",
		});

		const payload = mockCreate.mock.calls[0][0];
		expect(payload.reasoning_effort).toBe("low");
		expect(payload.verbosity).toBe("high");
	});
});

describe("AzureOpenAI reasoning effort config", () => {
	const ENV_KEYS = [
		"AZURE_OPENAI_REASONING_EFFORT",
		"AZURE_OPENAI_TOOL_REASONING_EFFORT",
		"AZURE_OPENAI_TOOL_CALL_API",
	];

	function setEnv(values: Record<string, string>) {
		for (const [k, v] of Object.entries(values)) process.env[k] = v;
	}

	function oneTool(provider: AzureOpenAI) {
		return provider.convertToolsToFunctions([
			{ toolName: "t1", description: "d", inputSchema: { type: "object" } },
			// biome-ignore lint/suspicious/noExplicitAny: minimal test fixture
		] as any);
	}

	afterEach(() => {
		for (const k of ENV_KEYS) delete process.env[k];
	});

	it("fetch uses AZURE_OPENAI_REASONING_EFFORT", async () => {
		setEnv({ AZURE_OPENAI_REASONING_EFFORT: "high" });
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = makeProvider();

		await provider.fetch(userMessages);

		expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("high");
	});

	it("chat tool call uses AZURE_OPENAI_TOOL_REASONING_EFFORT", async () => {
		setEnv({
			AZURE_OPENAI_REASONING_EFFORT: "high",
			AZURE_OPENAI_TOOL_REASONING_EFFORT: "none",
		});
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = makeProvider();

		await provider.fetchWithContextMessage(userMessages, oneTool(provider));

		expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("none");
	});

	it("stream with functions uses the tool effort", async () => {
		setEnv({
			AZURE_OPENAI_REASONING_EFFORT: "medium",
			AZURE_OPENAI_TOOL_REASONING_EFFORT: "none",
		});
		mockCreate.mockResolvedValue(fakeStream());
		const provider = makeProvider();

		await provider.fetchStreamWithContextMessage(
			userMessages,
			oneTool(provider),
		);

		expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("none");
	});

	it("stream without functions uses the plain effort", async () => {
		setEnv({
			AZURE_OPENAI_REASONING_EFFORT: "medium",
			AZURE_OPENAI_TOOL_REASONING_EFFORT: "none",
		});
		mockCreate.mockResolvedValue(fakeStream());
		const provider = makeProvider();

		await provider.fetchStreamWithContextMessage(userMessages, []);

		expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("medium");
	});

	it("tool call does not borrow the plain effort", async () => {
		setEnv({ AZURE_OPENAI_REASONING_EFFORT: "high" });
		mockCreate.mockResolvedValue(fakeStream());
		const provider = makeProvider();

		await provider.fetchStreamWithContextMessage(
			userMessages,
			oneTool(provider),
		);

		expect(Object.hasOwn(mockCreate.mock.calls[0][0], "reasoning_effort")).toBe(
			false,
		);
	});

	it("options.reasoning wins over env", async () => {
		setEnv({ AZURE_OPENAI_REASONING_EFFORT: "high" });
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = makeProvider();

		await provider.fetch(userMessages, { reasoning: "low" });

		expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("low");
	});

	it("constructor reasoningEffort wins over env", async () => {
		setEnv({ AZURE_OPENAI_REASONING_EFFORT: "high" });
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = new AzureOpenAI({
			endpoint: "https://example.azure.test",
			apiKey: "test-key",
			apiVersion: "2024-10-21",
			modelName: "gpt-test",
			reasoningEffort: "max",
		});

		await provider.fetch(userMessages);

		expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("max");
	});

	it("no config sends no reasoning_effort", async () => {
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = makeProvider();

		await provider.fetch(userMessages);
		await provider.fetchWithContextMessage(userMessages, oneTool(provider));

		for (const [payload] of mockCreate.mock.calls) {
			expect(Object.hasOwn(payload, "reasoning_effort")).toBe(false);
		}
	});
});

describe("AzureOpenAI role mapping", () => {
	it("maps MODEL history messages to role 'assistant'", () => {
		const provider = makeProvider();
		const messages = provider.generateMessages({
			query: "next",
			thread: {
				messages: [
					{
						messageId: "m1",
						role: "MODEL",
						timestamp: 1,
						content: { type: "text", parts: ["previous answer"] },
					},
				],
				// biome-ignore lint/suspicious/noExplicitAny: minimal test fixture
			} as any,
		});

		const history = messages.find((m) => m.content === "previous answer");
		expect(history?.role).toBe("assistant");
	});
});

describe("AzureOpenAI model-call logging", () => {
	let debugSpy: jest.SpyInstance;
	let infoSpy: jest.SpyInstance;
	let errorSpy: jest.SpyInstance;

	beforeEach(() => {
		debugSpy = jest.spyOn(loggers.model, "debug").mockImplementation();
		infoSpy = jest.spyOn(loggers.model, "info").mockImplementation();
		errorSpy = jest.spyOn(loggers.model, "error").mockImplementation();
	});

	afterEach(() => {
		debugSpy.mockRestore();
		infoSpy.mockRestore();
		errorSpy.mockRestore();
	});

	it("logs start (debug) and completion (info with durationMs) on fetch", async () => {
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = makeProvider();

		await provider.fetch(userMessages);

		expect(debugSpy).toHaveBeenCalledWith(
			expect.stringContaining("fetch"),
			expect.objectContaining({
				provider: "azure-openai",
				model: "gpt-test",
				messageCount: 1,
			}),
		);
		expect(infoSpy).toHaveBeenCalledWith(
			expect.stringContaining("fetch"),
			expect.objectContaining({ durationMs: expect.any(Number) }),
		);
	});

	it("never logs message contents or the apiKey", async () => {
		mockCreate.mockResolvedValue(textResponse("ok"));
		const provider = makeProvider();

		await provider.fetch([{ role: "user", content: "SECRET-CONTENT" }]);

		const allMeta = JSON.stringify([
			...debugSpy.mock.calls,
			...infoSpy.mock.calls,
		]);
		expect(allMeta).not.toContain("SECRET-CONTENT");
		expect(allMeta).not.toContain("test-key");
	});

	it("logs an error with the failure message and rethrows", async () => {
		mockCreate.mockRejectedValue(new Error("boom"));
		const provider = makeProvider();

		await expect(provider.fetch(userMessages)).rejects.toThrow("boom");
		expect(errorSpy).toHaveBeenCalledWith(
			expect.any(String),
			expect.objectContaining({ error: "boom" }),
		);
	});

	it("logs stream completion only after the stream is fully consumed", async () => {
		mockCreate.mockResolvedValue(fakeStream());
		const provider = makeProvider();

		const stream = await provider.fetchStreamWithContextMessage(
			userMessages,
			[],
		);
		expect(infoSpy).not.toHaveBeenCalled();

		for await (const _chunk of stream) {
			// drain
		}

		expect(infoSpy).toHaveBeenCalledWith(
			expect.any(String),
			expect.objectContaining({ durationMs: expect.any(Number) }),
		);
	});
});

describe("AzureOpenAI Responses tool-call path", () => {
	const ENV_KEYS = [
		"AZURE_OPENAI_REASONING_EFFORT",
		"AZURE_OPENAI_TOOL_REASONING_EFFORT",
		"AZURE_OPENAI_TOOL_CALL_API",
	];

	afterEach(() => {
		for (const k of ENV_KEYS) delete process.env[k];
		jest.restoreAllMocks();
	});

	function responsesProvider(env: Record<string, string> = {}): AzureOpenAI {
		process.env.AZURE_OPENAI_TOOL_CALL_API = "responses";
		for (const [k, v] of Object.entries(env)) process.env[k] = v;
		return new AzureOpenAI({
			endpoint: "https://example.azure.test",
			apiKey: "test-key",
			apiVersion: "2024-10-21",
			deployment: "dep-test",
			modelName: "gpt-test",
		});
	}

	function oneTool(provider: AzureOpenAI) {
		return provider.convertToolsToFunctions([
			{ toolName: "q", description: "d", inputSchema: { type: "object" } },
			// biome-ignore lint/suspicious/noExplicitAny: minimal test fixture
		] as any);
	}

	async function* toolTurnEvents(tag: string) {
		yield {
			type: "response.output_item.done",
			output_index: 0,
			item: {
				id: `rs_${tag}`,
				type: "reasoning",
				summary: [],
				encrypted_content: `ENC_${tag}`,
			},
		};
		const call = {
			type: "function_call",
			id: `fc_${tag}`,
			call_id: `call_${tag}`,
			name: "q",
			arguments: "",
		};
		yield { type: "response.output_item.added", output_index: 1, item: call };
		yield {
			type: "response.output_item.done",
			output_index: 1,
			item: { ...call, arguments: "{}" },
		};
		yield { type: "response.completed", response: { output: [] } };
	}

	async function* textEvents() {
		yield { type: "response.output_text.delta", delta: "done" };
		yield { type: "response.completed", response: { output: [] } };
	}

	async function drain(stream: AsyncIterable<unknown>) {
		for await (const _ of stream) {
			// drain
		}
	}

	function appendTurn(
		provider: AzureOpenAI,
		messages: ChatCompletionMessageParam[],
		tag: string,
	) {
		provider.appendAssistantToolCallTurn(messages, {
			content: null,
			toolCalls: [
				{
					id: `call_${tag}`,
					type: "function",
					function: { name: "q", arguments: "{}" },
				},
			],
		});
		provider.appendToolResult(messages, {
			toolCallId: `call_${tag}`,
			toolName: "q",
			content: `result_${tag}`,
		});
	}

	it("default config sends tool calls to chat.completions", async () => {
		mockCreate.mockResolvedValue(fakeStream());
		const provider = makeProvider();

		await provider.fetchStreamWithContextMessage(
			userMessages,
			oneTool(provider),
		);

		expect(mockCreate).toHaveBeenCalledTimes(1);
		expect(mockResponsesCreate).not.toHaveBeenCalled();
	});

	it("responses mode sends tool calls to responses.create", async () => {
		mockResponsesCreate.mockResolvedValue(toolTurnEvents("1"));
		const provider = responsesProvider({
			AZURE_OPENAI_TOOL_REASONING_EFFORT: "high",
		});

		await drain(
			await provider.fetchStreamWithContextMessage(
				userMessages,
				oneTool(provider),
			),
		);

		expect(mockCreate).not.toHaveBeenCalled();
		const payload = mockResponsesCreate.mock.calls[0][0];
		expect(payload).toEqual(
			expect.objectContaining({
				model: "dep-test",
				input: [{ role: "user", content: "hello" }],
				store: false,
				include: ["reasoning.encrypted_content"],
				reasoning: { effort: "high" },
				tool_choice: "auto",
				stream: true,
				tools: [
					expect.objectContaining({
						type: "function",
						name: "q",
						strict: false,
					}),
				],
			}),
		);
		expect("previous_response_id" in payload).toBe(false);
	});

	it("omits reasoning when no tool effort is set", async () => {
		mockResponsesCreate.mockResolvedValue(textEvents());
		const provider = responsesProvider({
			AZURE_OPENAI_REASONING_EFFORT: "high",
		});

		await drain(
			await provider.fetchStreamWithContextMessage(
				userMessages,
				oneTool(provider),
			),
		);

		expect("reasoning" in mockResponsesCreate.mock.calls[0][0]).toBe(false);
	});

	it("responses mode keeps no-tool calls on chat with the plain effort", async () => {
		const provider = responsesProvider({
			AZURE_OPENAI_REASONING_EFFORT: "low",
			AZURE_OPENAI_TOOL_REASONING_EFFORT: "high",
		});
		mockCreate.mockResolvedValueOnce(textResponse("ok"));
		mockCreate.mockResolvedValueOnce(fakeStream());

		await provider.fetch(userMessages);
		await provider.fetchStreamWithContextMessage(userMessages, []);

		expect(mockResponsesCreate).not.toHaveBeenCalled();
		expect(mockCreate.mock.calls[0][0].reasoning_effort).toBe("low");
		expect(mockCreate.mock.calls[1][0].reasoning_effort).toBe("low");
	});

	it("round-trips reasoning into the next request", async () => {
		const provider = responsesProvider();
		const messages: ChatCompletionMessageParam[] = [
			{ role: "user", content: "hello" },
		];
		const tools = oneTool(provider);
		mockResponsesCreate.mockResolvedValueOnce(toolTurnEvents("1"));
		mockResponsesCreate.mockResolvedValueOnce(textEvents());

		await drain(await provider.fetchStreamWithContextMessage(messages, tools));
		appendTurn(provider, messages, "1");
		await drain(await provider.fetchStreamWithContextMessage(messages, tools));

		expect(mockResponsesCreate.mock.calls[1][0].input).toEqual([
			{ role: "user", content: "hello" },
			{
				id: "rs_1",
				type: "reasoning",
				summary: [],
				encrypted_content: "ENC_1",
			},
			{
				type: "function_call",
				id: "fc_1",
				call_id: "call_1",
				name: "q",
				arguments: "{}",
			},
			{ type: "function_call_output", call_id: "call_1", output: "result_1" },
		]);
	});

	it("does not leak reasoning across concurrent message arrays", async () => {
		const provider = responsesProvider();
		const a: ChatCompletionMessageParam[] = [{ role: "user", content: "a" }];
		const b: ChatCompletionMessageParam[] = [{ role: "user", content: "b" }];
		const tools = oneTool(provider);
		mockResponsesCreate.mockResolvedValueOnce(toolTurnEvents("A"));
		mockResponsesCreate.mockResolvedValueOnce(toolTurnEvents("B"));
		mockResponsesCreate.mockResolvedValue(textEvents());

		const streamA = await provider.fetchStreamWithContextMessage(a, tools);
		const streamB = await provider.fetchStreamWithContextMessage(b, tools);
		await drain(streamA);
		await drain(streamB);
		appendTurn(provider, b, "B");
		appendTurn(provider, a, "A");
		await drain(await provider.fetchStreamWithContextMessage(a, tools));
		await drain(await provider.fetchStreamWithContextMessage(b, tools));

		const nextA = JSON.stringify(mockResponsesCreate.mock.calls[2][0].input);
		const nextB = JSON.stringify(mockResponsesCreate.mock.calls[3][0].input);
		expect(nextA).toContain("ENC_A");
		expect(nextA).not.toContain("ENC_B");
		expect(nextB).toContain("ENC_B");
		expect(nextB).not.toContain("ENC_A");
	});

	it("drops a pending turn that was never appended", async () => {
		const provider = responsesProvider();
		const messages: ChatCompletionMessageParam[] = [
			{ role: "user", content: "hello" },
		];
		const tools = oneTool(provider);
		mockResponsesCreate.mockResolvedValueOnce(toolTurnEvents("1"));
		mockResponsesCreate.mockResolvedValueOnce(textEvents());
		mockResponsesCreate.mockResolvedValue(textEvents());

		await drain(await provider.fetchStreamWithContextMessage(messages, tools));
		await drain(await provider.fetchStreamWithContextMessage(messages, tools));
		appendTurn(provider, messages, "2");
		await drain(await provider.fetchStreamWithContextMessage(messages, tools));

		expect(
			JSON.stringify(mockResponsesCreate.mock.calls[2][0].input),
		).not.toContain("ENC_1");
	});

	it("falls back to chat without reasoning when functions empty mid-loop", async () => {
		const provider = responsesProvider({
			AZURE_OPENAI_REASONING_EFFORT: "low",
		});
		const messages: ChatCompletionMessageParam[] = [
			{ role: "user", content: "hello" },
		];
		mockResponsesCreate.mockResolvedValueOnce(toolTurnEvents("1"));
		mockCreate.mockResolvedValueOnce(fakeStream());

		await drain(
			await provider.fetchStreamWithContextMessage(messages, oneTool(provider)),
		);
		appendTurn(provider, messages, "1");
		await drain(await provider.fetchStreamWithContextMessage(messages, []));

		expect(mockCreate).toHaveBeenCalledTimes(1);
		const payload = mockCreate.mock.calls[0][0];
		expect(JSON.stringify(payload.messages)).not.toContain("ENC_1");
		expect(payload.reasoning_effort).toBe("low");
	});

	it("maps verbosity to text.verbosity", async () => {
		mockResponsesCreate.mockResolvedValue(textEvents());
		const provider = responsesProvider();

		await drain(
			await provider.fetchStreamWithContextMessage(
				userMessages,
				oneTool(provider),
				{ verbosity: "low" },
			),
		);

		expect(mockResponsesCreate.mock.calls[0][0].text).toEqual({
			verbosity: "low",
		});
	});

	it("passes toolChoice required through", async () => {
		mockResponsesCreate.mockResolvedValue(textEvents());
		const provider = responsesProvider();

		await drain(
			await provider.fetchStreamWithContextMessage(
				userMessages,
				oneTool(provider),
				{ toolChoice: "required" },
			),
		);

		expect(mockResponsesCreate.mock.calls[0][0].tool_choice).toBe("required");
	});

	it("returns { __raw } for broken non-stream tool arguments", async () => {
		mockResponsesCreate.mockResolvedValue({
			output: [
				{
					type: "function_call",
					id: "fc_1",
					call_id: "call_1",
					name: "q",
					arguments: "{bad",
				},
			],
		});
		const provider = responsesProvider();

		const result = await provider.fetchWithContextMessage(
			userMessages,
			oneTool(provider),
		);

		expect(mockCreate).not.toHaveBeenCalled();
		expect("stream" in mockResponsesCreate.mock.calls[0][0]).toBe(false);
		expect(result).toEqual({
			content: undefined,
			toolCalls: [{ name: "q", arguments: { __raw: "{bad" } }],
		});
	});

	it("logs which API served the call", async () => {
		const debugSpy = jest.spyOn(loggers.model, "debug").mockImplementation();
		jest.spyOn(loggers.model, "info").mockImplementation();
		mockResponsesCreate.mockResolvedValue(textEvents());
		const provider = responsesProvider();

		await drain(
			await provider.fetchStreamWithContextMessage(
				userMessages,
				oneTool(provider),
			),
		);

		expect(debugSpy).toHaveBeenCalledWith(
			expect.any(String),
			expect.objectContaining({ api: "responses" }),
		);
	});
});
