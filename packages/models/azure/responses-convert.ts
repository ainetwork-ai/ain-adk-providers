import type { FetchResponse, ToolCall } from "@ainetwork/adk/types/connector";
import type {
	ChatCompletionAssistantMessageParam,
	ChatCompletionMessageParam,
	ChatCompletionTool,
} from "openai/resources";
import type {
	FunctionTool,
	Response,
	ResponseInputItem,
	ResponseReasoningItem,
} from "openai/resources/responses/responses";

/**
 * Key of the non-enumerable property that carries a Responses tool turn's
 * reasoning items and function_call item ids on the Chat-shaped assistant
 * message. Non-enumerable: JSON, Object.keys and spread copies never see it,
 * so memory persistence and logs never carry encrypted reasoning.
 */
export const PENDING_TURN: unique symbol = Symbol(
	"ainetwork.azure.pendingToolTurn",
);

export interface PendingToolTurn {
	/** Reasoning output items, replayed before the turn's function calls. */
	reasoning: ResponseReasoningItem[];
	/** call_id → function_call item id (fc_…). */
	functionCallItemIds: Record<string, string>;
}

type WithPendingTurn = ChatCompletionAssistantMessageParam & {
	[PENDING_TURN]?: PendingToolTurn;
};

export function attachPendingTurn(
	message: ChatCompletionAssistantMessageParam,
	turn: PendingToolTurn,
): void {
	Object.defineProperty(message, PENDING_TURN, {
		value: turn,
		enumerable: false,
		configurable: true,
		writable: true,
	});
}

function readPendingTurn(
	message: ChatCompletionAssistantMessageParam,
): PendingToolTurn | undefined {
	return (message as WithPendingTurn)[PENDING_TURN];
}

/** Flattens Chat content to a string. Only text parts are supported. */
function textOf(
	content: string | ReadonlyArray<{ type: string }> | null | undefined,
): string {
	if (content == null) return "";
	if (typeof content === "string") return content;
	return content
		.map((part) => {
			if (part.type !== "text") {
				throw new Error(`unsupported content part: ${part.type}`);
			}
			return (part as { text?: string }).text ?? "";
		})
		.join("\n");
}

/** Converts Chat Completions history to Responses input items. */
export function toResponsesInput(
	messages: ChatCompletionMessageParam[],
): ResponseInputItem[] {
	const input: ResponseInputItem[] = [];
	for (const message of messages) {
		switch (message.role) {
			case "system":
			case "developer":
			case "user":
				input.push({ role: message.role, content: textOf(message.content) });
				break;
			case "assistant": {
				const toolCalls = message.tool_calls ?? [];
				const turn =
					toolCalls.length > 0 ? readPendingTurn(message) : undefined;
				if (turn) input.push(...turn.reasoning);
				const text = textOf(message.content);
				if (text) input.push({ role: "assistant", content: text });
				for (const call of toolCalls) {
					if (call.type !== "function") {
						throw new Error(`unsupported tool call type: ${call.type}`);
					}
					const itemId = turn?.functionCallItemIds[call.id];
					input.push({
						type: "function_call",
						...(itemId ? { id: itemId } : {}),
						call_id: call.id,
						name: call.function.name,
						arguments: call.function.arguments,
					});
				}
				break;
			}
			case "tool":
				input.push({
					type: "function_call_output",
					call_id: message.tool_call_id,
					output: textOf(message.content),
				});
				break;
			default:
				throw new Error(
					`unsupported message role: ${(message as { role: string }).role}`,
				);
		}
	}
	return input;
}

/**
 * Converts Chat function tools to Responses function tools. `strict` defaults
 * to false: MCP schemas rarely meet strict-mode rules and Responses would 400.
 */
export function toResponsesTools(
	functions: ChatCompletionTool[],
): FunctionTool[] {
	return functions.map((tool) => {
		if (tool.type !== "function") {
			throw new Error(`unsupported tool type: ${tool.type}`);
		}
		const { name, description, parameters, strict } = tool.function;
		return {
			type: "function",
			name,
			...(description !== undefined ? { description } : {}),
			parameters: parameters ?? null,
			strict: strict ?? false,
		};
	});
}

/** Broken JSON is forwarded as `{ __raw }` so callers can surface it (0.8.10 behavior). */
export function parseToolArguments(raw: string): Record<string, unknown> {
	try {
		return JSON.parse(raw);
	} catch {
		return { __raw: raw };
	}
}

/** Maps a non-streaming Responses result to the 0.8.10 FetchResponse shape. */
export function toFetchResponse(response: Response): FetchResponse {
	const texts: string[] = [];
	const toolCalls: ToolCall[] = [];
	for (const item of response.output) {
		if (item.type === "message") {
			for (const part of item.content) {
				if (part.type === "output_text") texts.push(part.text);
			}
		} else if (item.type === "function_call") {
			toolCalls.push({
				name: item.name,
				arguments: parseToolArguments(item.arguments),
			});
		}
	}
	const content = texts.join("");
	return {
		content: content || undefined,
		toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
	};
}
