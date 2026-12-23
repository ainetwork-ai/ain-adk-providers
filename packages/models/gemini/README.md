# @ainetwork/adk-provider-model-gemini

Google Gemini model provider for `@ainetwork/adk`.

## Structured output

When the ADK passes `ModelFetchOptions.responseSchema` (the intent router does), the provider sends it as `responseJsonSchema` with `responseMimeType: "application/json"`. This path has not yet been verified against the live Gemini API in this release.
