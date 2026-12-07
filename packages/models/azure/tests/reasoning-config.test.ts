import { loggers } from "@ainetwork/adk/utils/logger";
import {
	parseReasoningEffort,
	resolveReasoningConfig,
} from "../reasoning-config";

afterEach(() => {
	jest.restoreAllMocks();
});

describe("parseReasoningEffort", () => {
	it.each(["none", "minimal", "low", "medium", "high", "xhigh", "max"])(
		"accepts %s",
		(v) => expect(parseReasoningEffort(v, "K")).toBe(v),
	);

	it("trims and lowercases", () =>
		expect(parseReasoningEffort(" High ", "K")).toBe("high"));

	it("empty is unset", () => {
		expect(parseReasoningEffort("", "K")).toBeUndefined();
		expect(parseReasoningEffort("   ", "K")).toBeUndefined();
		expect(parseReasoningEffort(undefined, "K")).toBeUndefined();
	});

	it("unknown value is ignored with a warning", () => {
		const warn = jest.spyOn(loggers.model, "warn").mockImplementation();
		expect(
			parseReasoningEffort("turbo", "AZURE_OPENAI_REASONING_EFFORT"),
		).toBeUndefined();
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("AZURE_OPENAI_REASONING_EFFORT"),
			expect.anything(),
		);
	});
});

describe("resolveReasoningConfig", () => {
	it("reads env", () =>
		expect(
			resolveReasoningConfig(
				{},
				{
					AZURE_OPENAI_REASONING_EFFORT: "low",
					AZURE_OPENAI_TOOL_REASONING_EFFORT: "high",
					AZURE_OPENAI_TOOL_CALL_API: "responses",
				},
			),
		).toEqual({
			reasoningEffort: "low",
			toolReasoningEffort: "high",
			toolCallApi: "responses",
		}));

	it("constructor beats env", () => {
		const cfg = resolveReasoningConfig(
			{
				reasoningEffort: "max",
				toolReasoningEffort: "none",
				toolCallApi: "chat",
			},
			{
				AZURE_OPENAI_REASONING_EFFORT: "low",
				AZURE_OPENAI_TOOL_REASONING_EFFORT: "high",
				AZURE_OPENAI_TOOL_CALL_API: "responses",
			},
		);
		expect(cfg).toEqual({
			reasoningEffort: "max",
			toolReasoningEffort: "none",
			toolCallApi: "chat",
		});
	});

	it("defaults match 0.8.10", () =>
		expect(resolveReasoningConfig({}, {})).toEqual({
			reasoningEffort: undefined,
			toolReasoningEffort: undefined,
			toolCallApi: "chat",
		}));

	it("tool effort does not fall back to the plain effort", () =>
		expect(
			resolveReasoningConfig({}, { AZURE_OPENAI_REASONING_EFFORT: "high" })
				.toolReasoningEffort,
		).toBeUndefined());

	it("api value is trimmed and lowercased", () =>
		expect(
			resolveReasoningConfig({}, { AZURE_OPENAI_TOOL_CALL_API: " Responses " })
				.toolCallApi,
		).toBe("responses"));

	it("unknown api falls back to chat with a warning", () => {
		const warn = jest.spyOn(loggers.model, "warn").mockImplementation();
		expect(
			resolveReasoningConfig({}, { AZURE_OPENAI_TOOL_CALL_API: "grpc" })
				.toolCallApi,
		).toBe("chat");
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining("AZURE_OPENAI_TOOL_CALL_API"),
			expect.anything(),
		);
	});

	it("reads process.env when no env is passed", () => {
		process.env.AZURE_OPENAI_TOOL_REASONING_EFFORT = "xhigh";
		try {
			expect(resolveReasoningConfig({}).toolReasoningEffort).toBe("xhigh");
		} finally {
			delete process.env.AZURE_OPENAI_TOOL_REASONING_EFFORT;
		}
	});
});
