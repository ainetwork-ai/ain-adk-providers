import { loggers } from "@ainetwork/adk/utils/logger";
import type { ReasoningEffort } from "openai/resources/shared";

export type AzureReasoningEffort = Exclude<ReasoningEffort, null>;
export type ToolCallApi = "chat" | "responses";

export interface AzureReasoningConfig {
	/** Effort for calls without tools. Unset: no `reasoning_effort` is sent. */
	reasoningEffort?: AzureReasoningEffort;
	/** Effort for calls with tools. Unset: none is sent (never borrows `reasoningEffort`). */
	toolReasoningEffort?: AzureReasoningEffort;
	/** API used for calls with tools. */
	toolCallApi: ToolCallApi;
}

export const REASONING_EFFORT_ENV = "AZURE_OPENAI_REASONING_EFFORT";
export const TOOL_REASONING_EFFORT_ENV = "AZURE_OPENAI_TOOL_REASONING_EFFORT";
export const TOOL_CALL_API_ENV = "AZURE_OPENAI_TOOL_CALL_API";

const EFFORTS: readonly AzureReasoningEffort[] = [
	"none",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];
const TOOL_CALL_APIS: readonly ToolCallApi[] = ["chat", "responses"];

/**
 * Parses one reasoning effort value. Empty means unset. An unknown value is
 * ignored with a warning so a typo in env never takes an agent down.
 * Whether the deployed model supports the value is not checked here.
 */
export function parseReasoningEffort(
	value: string | undefined,
	key: string,
): AzureReasoningEffort | undefined {
	const raw = value?.trim().toLowerCase();
	if (!raw) return undefined;
	if ((EFFORTS as readonly string[]).includes(raw)) {
		return raw as AzureReasoningEffort;
	}
	loggers.model.warn(
		`[azure-openai] ignoring ${key}: unknown reasoning effort`,
		{
			key,
			value: raw,
			allowed: EFFORTS,
		},
	);
	return undefined;
}

function parseToolCallApi(value: string | undefined): ToolCallApi {
	const raw = value?.trim().toLowerCase();
	if (!raw) return "chat";
	if ((TOOL_CALL_APIS as readonly string[]).includes(raw)) {
		return raw as ToolCallApi;
	}
	loggers.model.warn(
		`[azure-openai] ignoring ${TOOL_CALL_API_ENV}: unknown API, using chat`,
		{ key: TOOL_CALL_API_ENV, value: raw, allowed: TOOL_CALL_APIS },
	);
	return "chat";
}

/** Constructor values win over env. Nothing set keeps 0.8.10 behavior. */
export function resolveReasoningConfig(
	input: Partial<AzureReasoningConfig>,
	env: NodeJS.ProcessEnv = process.env,
): AzureReasoningConfig {
	return {
		reasoningEffort:
			input.reasoningEffort ??
			parseReasoningEffort(env[REASONING_EFFORT_ENV], REASONING_EFFORT_ENV),
		toolReasoningEffort:
			input.toolReasoningEffort ??
			parseReasoningEffort(
				env[TOOL_REASONING_EFFORT_ENV],
				TOOL_REASONING_EFFORT_ENV,
			),
		toolCallApi: input.toolCallApi ?? parseToolCallApi(env[TOOL_CALL_API_ENV]),
	};
}
