import type { LLMStream, StreamChunk } from "@ainetwork/adk/types/stream";
import { loggers } from "@ainetwork/adk/utils/logger";
import type {
	ResponseFunctionToolCall,
	ResponseStreamEvent,
} from "openai/resources/responses/responses";
import type { PendingToolTurn, PendingTurnItem } from "./responses-convert";

interface CallState {
	/** Dense index among function calls only (core assembles by this). */
	index: number;
	/** Length of arguments already emitted as deltas. */
	sent: number;
}

/**
 * Adapts a Responses event stream to ADK stream chunks shaped like Chat
 * Completions deltas. Failed or error events throw so a broken call never
 * passes as an empty answer. After a clean drain with at least one function
 * call, `onToolTurn` receives the turn's reasoning, message and function_call
 * items in output order, to replay on the next request.
 */
export function createResponsesStreamAdapter(
	events: AsyncIterable<ResponseStreamEvent>,
	model: string,
	onToolTurn: (turn: PendingToolTurn) => void,
): LLMStream {
	const metadata = { provider: "openai", api: "responses", model };
	return {
		async *[Symbol.asyncIterator](): AsyncIterator<StreamChunk> {
			// Completed output items by output_index, replayed in this order.
			const turnItems = new Map<number, PendingTurnItem>();
			const calls = new Map<number, CallState>();

			function* openCall(
				outputIndex: number,
				item: ResponseFunctionToolCall,
			): Generator<StreamChunk, CallState> {
				const state: CallState = { index: calls.size, sent: 0 };
				calls.set(outputIndex, state);
				yield {
					delta: {
						tool_calls: [
							{
								index: state.index,
								id: item.call_id,
								type: "function",
								function: { name: item.name, arguments: "" },
							},
						],
					},
					metadata,
				};
				return state;
			}

			function* emitArguments(
				state: CallState,
				args: string,
			): Generator<StreamChunk> {
				if (!args) return;
				state.sent += args.length;
				yield {
					delta: {
						tool_calls: [{ index: state.index, function: { arguments: args } }],
					},
					metadata,
				};
			}

			for await (const event of events) {
				switch (event.type) {
					case "response.output_text.delta":
						if (event.delta) {
							yield {
								delta: { role: "assistant", content: event.delta },
								metadata,
							};
						}
						break;
					case "response.output_item.added":
						if (event.item.type === "function_call") {
							const state = yield* openCall(event.output_index, event.item);
							yield* emitArguments(state, event.item.arguments ?? "");
						}
						break;
					case "response.function_call_arguments.delta": {
						const state = calls.get(event.output_index);
						if (state) yield* emitArguments(state, event.delta);
						break;
					}
					case "response.output_item.done":
						if (event.item.type === "function_call") {
							const item = event.item;
							const state =
								calls.get(event.output_index) ??
								(yield* openCall(event.output_index, item));
							yield* emitArguments(
								state,
								(item.arguments ?? "").slice(state.sent),
							);
							turnItems.set(event.output_index, item);
						} else if (
							event.item.type === "reasoning" ||
							event.item.type === "message"
						) {
							turnItems.set(event.output_index, event.item);
						}
						break;
					case "response.completed":
						yield {
							finish_reason: calls.size > 0 ? "tool_calls" : "stop",
							metadata,
						};
						break;
					case "response.incomplete":
						loggers.model.warn("[azure-openai] Responses stream incomplete", {
							provider: "azure-openai",
							model,
							reason: event.response.incomplete_details?.reason,
						});
						yield { finish_reason: "length", metadata };
						break;
					case "response.failed": {
						const error = event.response.error;
						throw new Error(
							`Responses stream failed: ${error?.code ?? "unknown"}: ${error?.message ?? ""}`,
						);
					}
					case "error":
						throw new Error(
							`Responses stream error: ${event.code ?? "unknown"}: ${event.message}`,
						);
				}
			}

			if (calls.size > 0) {
				const items = [...turnItems.entries()]
					.sort(([a], [b]) => a - b)
					.map(([, item]) => item);
				onToolTurn({ items });
			}
		},
		metadata: { provider: "openai", api: "responses" },
	};
}
