import type { CanonicalMessageObject } from "@ainetwork/adk/types/memory";
import { AzureOpenAI } from "../index";

function makeProvider(): AzureOpenAI {
	return new AzureOpenAI({
		endpoint: "https://example.azure.test",
		apiKey: "test-key",
		apiVersion: "2024-10-21",
		modelName: "gpt-test",
	});
}

function inputWith(mimeType: string, size?: number): CanonicalMessageObject {
	return {
		messageId: "in-1",
		role: "USER" as CanonicalMessageObject["role"],
		timestamp: 1,
		schemaVersion: 2,
		parts: [
			{ kind: "text", text: "이 사진 설명해줘" },
			{ kind: "artifact", artifactId: "art-1", mimeType, size },
		],
	};
}

const QUERY = "이 사진 설명해줘";
const bytes = () =>
	jest.fn(async () => ({
		body: new Uint8Array([1, 2, 3]),
		mimeType: "image/png",
	}));

describe("AzureOpenAI.generateMessages native artifact input", () => {
	it("adds an image_url block for a loaded image artifact", async () => {
		const resolve = bytes();
		const messages = await makeProvider().generateMessages({
			query: QUERY,
			input: inputWith("image/png", 3),
			resolveArtifactContent: resolve,
		});

		expect(resolve).toHaveBeenCalledWith("art-1");
		expect(messages.at(-1)).toEqual({
			role: "user",
			content: [
				{ type: "text", text: QUERY },
				{ type: "image_url", image_url: { url: "data:image/png;base64,AQID" } },
			],
		});
	});

	it("keeps string content for an unsupported mime type without loading", async () => {
		const resolve = bytes();
		const messages = await makeProvider().generateMessages({
			query: QUERY,
			input: inputWith("application/pdf", 3),
			resolveArtifactContent: resolve,
		});

		expect(resolve).not.toHaveBeenCalled();
		expect(messages.at(-1)).toEqual({ role: "user", content: QUERY });
	});

	it("keeps string content when the loader throws", async () => {
		const messages = await makeProvider().generateMessages({
			query: QUERY,
			input: inputWith("image/png", 3),
			resolveArtifactContent: jest.fn(async () => {
				throw new Error("gone");
			}),
		});

		expect(messages.at(-1)).toEqual({ role: "user", content: QUERY });
	});

	it("skips artifacts over the 15MB budget or without a size", async () => {
		for (const size of [15 * 1024 * 1024 + 1, undefined]) {
			const resolve = bytes();
			const messages = await makeProvider().generateMessages({
				query: QUERY,
				input: inputWith("image/png", size),
				resolveArtifactContent: resolve,
			});

			expect(resolve).not.toHaveBeenCalled();
			expect(messages.at(-1)).toEqual({ role: "user", content: QUERY });
		}
	});

	it("does not load artifacts when nativeInput is disabled", async () => {
		const resolve = bytes();
		const messages = await new AzureOpenAI({
			endpoint: "https://example.azure.test",
			apiKey: "test-key",
			apiVersion: "2024-10-21",
			modelName: "gpt-test",
			nativeInput: false,
		}).generateMessages({
			query: QUERY,
			input: inputWith("image/png", 3),
			resolveArtifactContent: resolve,
		});

		expect(resolve).not.toHaveBeenCalled();
		expect(messages.at(-1)).toEqual({ role: "user", content: QUERY });
	});

	it("keeps string content when no loader is given", async () => {
		const messages = await makeProvider().generateMessages({
			query: QUERY,
			input: inputWith("image/png", 3),
		});

		expect(messages.at(-1)).toEqual({ role: "user", content: QUERY });
	});
});

function historyThread(sizes: Record<string, number>) {
	const user = (artifactId: string) => ({
		messageId: artifactId,
		role: "USER",
		timestamp: 1,
		schemaVersion: 2,
		parts: [
			{ kind: "text", text: `look at ${artifactId}` },
			{
				kind: "artifact",
				artifactId,
				mimeType: "image/png",
				size: sizes[artifactId],
			},
		],
	});
	return {
		threadId: "t",
		userId: "u",
		type: "CHAT",
		title: "t",
		messages: [
			user("old"),
			{
				messageId: "m",
				role: "MODEL",
				timestamp: 2,
				schemaVersion: 2,
				parts: [{ kind: "text", text: "ok" }],
			},
			user("new"),
		],
	} as never;
}

describe("AzureOpenAI.generateMessages history images", () => {
	const image = { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } };

	it("keeps earlier images on the turn they were sent in", async () => {
		const resolve = bytes();
		const messages = await makeProvider().generateMessages({
			query: "and now?",
			thread: historyThread({ old: 3, new: 3 }),
			resolveArtifactContent: resolve,
		});

		expect(messages[0].content).toEqual([expect.objectContaining({ type: "text" }), image]);
		expect(messages[1]).toEqual({ role: "assistant", content: "ok" });
		expect(messages[2].content).toEqual([expect.objectContaining({ type: "text" }), image]);
		expect(messages[3]).toEqual({ role: "user", content: "and now?" });
	});

	it("drops the oldest image first when the byte budget runs out", async () => {
		const resolve = bytes();
		const messages = await makeProvider().generateMessages({
			query: "and now?",
			thread: historyThread({ old: 10 * 1024 * 1024, new: 10 * 1024 * 1024 }),
			resolveArtifactContent: resolve,
		});

		expect(resolve.mock.calls).toEqual([["new"]]);
		expect(typeof messages[0].content).toBe("string");
		expect(messages[2].content).toHaveLength(2);
	});
});
