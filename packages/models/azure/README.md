# @ainetwork/adk-provider-model-azure

Azure OpenAI model provider for `@ainetwork/adk`.

## Structured output

When the ADK passes `ModelFetchOptions.responseSchema` (the intent router does), the provider requests strict JSON-schema output (`response_format: { type: "json_schema", json_schema: { …, strict: true } }`). This requires an Azure OpenAI API version (`apiVersion`) that supports the `json_schema` response format, and the schema must be strict-mode compatible (every property in `required`, `additionalProperties: false` on every object).
