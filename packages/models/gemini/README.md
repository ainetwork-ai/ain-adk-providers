# @ainetwork/adk-provider-model-gemini

Google Gemini model provider for `@ainetwork/adk`.

## Structured output

When the ADK passes `ModelFetchOptions.responseSchema` to `fetch()` (the intent router does), the provider sends it as `responseJsonSchema` with `responseMimeType: "application/json"`. This path has not yet been verified against the live Gemini API in this release. `fetchWithContextMessage` and `fetchStreamWithContextMessage` do not use `responseSchema`.

## ADK 0.9 interface

Implements the ADK 0.9 model interface `generateMessages({ query, history?, systemPrompt? })`, where `history` is the context already projected by the ADK. `ModelFetchOptions.signal` aborts the request (passed as `abortSignal`).
