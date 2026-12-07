# AINetwork ADK Providers

This monorepo contains official and community-driven provider packages for the [AINetwork Agent Development Kit (ADK)](https://github.com/ainetwork-ai/ain-adk). These packages extend the capabilities of ADK agents by enabling them to connect to various Large Language Models (LLMs) and memory/database systems.

## Packages

This repository is managed using [Lerna](https://lerna.js.org/) and [Yarn Workspaces](https://classic.yarnpkg.com/lang/en/docs/workspaces/).

### Model Providers

-   [`packages/models/azure`](./packages/models/azure/): A provider to integrate with Azure OpenAI models.
-   [`packages/models/gemini`](./packages/models/gemini/): A provider to integrate with Google Gemini models.

### Memory Providers

-   [`packages/memory/inmemory`](./packages/memory/inmemory/): A simple, non-persistent in-memory provider for agent state and conversation history.
-   [`packages/memory/mongodb`](./packages/memory/mongodb/): A persistent memory provider using MongoDB to store agent data.

### Auth Providers

-   [`packages/auth/firebase`](./packages/auth/firebase/): A provider to integrate with Firebase auth.

## Azure OpenAI reasoning settings

`@ainetwork/adk-provider-model-azure` takes three optional settings, from the constructor or from env. Env is read once, when the provider is constructed. Precedence: per-call `options.reasoning` > constructor > env > not sent.

| Constructor field | Env | Values | When unset |
|---|---|---|---|
| `reasoningEffort` | `AZURE_OPENAI_REASONING_EFFORT` | `none` `minimal` `low` `medium` `high` `xhigh` `max` | No `reasoning_effort` is sent on calls without tools. |
| `toolReasoningEffort` | `AZURE_OPENAI_TOOL_REASONING_EFFORT` | Same as above | No effort is sent on calls with tools. It never falls back to `reasoningEffort`. |
| `toolCallApi` | `AZURE_OPENAI_TOOL_CALL_API` | `chat` `responses` | `chat` (Chat Completions) |

-   `reasoningEffort` applies to calls without tools. `toolReasoningEffort` applies to calls with tools.
-   With `toolCallApi` set to `responses`, calls with tools use the Responses API: `store: false`, and encrypted reasoning is carried between tool-loop turns. The request `model` is `deployment`, or `modelName` when no deployment is set. Calls without tools stay on Chat Completions.
-   An unknown value is ignored with a warning. The provider does not check which values the deployed model supports.

With none of the three set, the provider behaves as 0.8.10. Models that accept function tools on Chat Completions need nothing new. Add settings only for a model that rejects that combination.

What a model accepts with function tools decides the setup:

| The model, with function tools | Examples | Setup |
|---|---|---|
| Takes no reasoning parameter | gpt-4o, gpt-4.1 | Nothing. Leave all three unset. Do not use `responses`. |
| Accepts any effort on Chat Completions | gpt-5 | Nothing. To pick an effort, set `AZURE_OPENAI_TOOL_REASONING_EFFORT`. |
| Accepts only `none` on Chat Completions. Unset also fails, because the server then applies its default effort. | gpt-6.1-terra (checked 2026-12-07). Reported: gpt-6-luna, gpt-6-sol, gpt-5.6. | `AZURE_OPENAI_TOOL_REASONING_EFFORT=none`. For reasoning in the tool loop, use `AZURE_OPENAI_TOOL_CALL_API=responses` with any effort instead. |
| Rejects `none` | Reported: gpt-6.1-sol, gpt-6-astra | `AZURE_OPENAI_TOOL_CALL_API=responses`. Leave `AZURE_OPENAI_TOOL_REASONING_EFFORT` unset, or set it to `low` or above. Do not set either effort to `none`. |

-   Use `responses` only with reasoning models. It always requests encrypted reasoning.
-   The configured `apiVersion` must support the Responses API.
-   The examples marked "Reported" come from public issue reports, not from Azure documentation. Model support changes, so read the 400 message:

| 400 message | Setup to use |
|---|---|
| `Function tools with reasoning_effort are not supported for <model> in /v1/chat/completions` | Set the tool effort to `none`, or switch to `responses`. |
| `reasoning_effort does not support none with this model` | Use `responses` with an effort other than `none`. |

## Getting Started

To see how to use this package in your project, check out our comprehensive examples:

👉 **[View Examples](https://github.com/ainetwork-ai/ain-adk-providers/tree/main/examples)**

## Development

### Prerequisites

-   [Node.js](https://nodejs.org/) (v20 or higher)
-   [Yarn](https://yarnpkg.com/)

### Installation

Clone the repository and install all dependencies using Yarn.

```bash
git clone https://github.com/ainetwork-ai/ain-adk-providers.git
cd ain-adk-providers
yarn install
```

### Available Scripts

You can run the following scripts from the root directory:

-   `yarn build`: Builds all packages using `tsup`.
-   `yarn clean`: Removes `dist` directories from all packages.
-   `yarn lint`: Checks for code quality and style issues using Biome.
-   `yarn lint:write`: Automatically fixes linting and formatting issues.
-   `yarn update:adk`: Updates the `@ainetwork/adk` dependency across all packages.

### Running Examples

The [`examples`](./examples/) directory contains sample agents that demonstrate how to use these providers. Check the `README.md` file in each example directory for specific instructions.

## Publishing

This project uses Lerna to manage versioning and publishing to NPM.

Before publishing, ensure all changes are committed. Then, run the following command:

```bash
yarn publish
```

This will prompt you to select the new version for each changed package (if in independent mode) and publish them to the NPM registry.

## License

This project is licensed under the MIT License.
