# AINetwork ADK Providers

> **These packages have moved.** From 0.9 on, the `@ainetwork/adk-provider-*` packages are developed and released in the [`ain-adk`](https://github.com/ainetwork-ai/ain-adk) repository, under [`packages/providers`](https://github.com/ainetwork-ai/ain-adk/tree/main/packages/providers), together with the SDK. Package names on npm are unchanged.
>
> This repository now holds only the 0.8.x line (`main` and `0.8.x`), for patch releases. Please open issues and pull requests for 0.9 and later in `ain-adk`. See its [README](https://github.com/ainetwork-ai/ain-adk#readme) for adding a provider and for releases.

This monorepo contains official and community-driven provider packages for the [AINetwork Agent Development Kit (ADK)](https://github.com/ainetwork-ai/ain-adk). These packages extend the capabilities of ADK agents by enabling them to connect to various Large Language Models (LLMs) and memory/database systems.

## Packages

This repository is managed using [Lerna](https://lerna.js.org/) (independent versioning) on top of [pnpm workspaces](https://pnpm.io/workspaces). Each package is published to npm as `@ainetwork/adk-provider-*`.

### Model Providers

-   [`packages/models/azure`](./packages/models/azure/): A provider to integrate with Azure OpenAI models.
-   [`packages/models/gemini`](./packages/models/gemini/): A provider to integrate with Google Gemini models.

### Memory Providers

-   [`packages/memory/inmemory`](./packages/memory/inmemory/): A simple, non-persistent in-memory provider for agent state and conversation history.
-   [`packages/memory/mongodb`](./packages/memory/mongodb/): A persistent memory provider using MongoDB to store agent data.

### Auth Providers

-   [`packages/auth/firebase`](./packages/auth/firebase/): A provider to integrate with Firebase auth.
-   [`packages/auth/google`](./packages/auth/google/): A provider to authenticate with Google identity tokens.
-   [`packages/auth/m365`](./packages/auth/m365/): A provider to authenticate with Microsoft 365 (Entra ID) tokens.
-   [`packages/auth/next`](./packages/auth/next/): A provider that verifies NextAuth (HS256) session JWTs issued by a Next.js frontend.

### Authz Providers

-   [`packages/authz/mongodb`](./packages/authz/mongodb/): A MongoDB-backed authorization (RBAC) provider.

## Getting Started

To see how to use this package in your project, check out our comprehensive examples:

👉 **[View Examples](https://github.com/ainetwork-ai/ain-adk-providers/tree/main/examples)**

## Development

### Prerequisites

-   [Node.js](https://nodejs.org/) (v20 or higher)
-   [pnpm](https://pnpm.io/) (v10; pinned via `packageManager`)

### Installation

Clone the repository and install all dependencies using pnpm.

```bash
git clone https://github.com/ainetwork-ai/ain-adk-providers.git
cd ain-adk-providers
pnpm install
```

> **Local ADK checkout.** The root `pnpm.overrides` pins `@ainetwork/adk` to `file:../ain-adk`, so a sibling [`ain-adk`](https://github.com/ainetwork-ai/ain-adk) checkout (built with `pnpm build`) is expected next to this repository. Package `peerDependencies` keep the registry range for publishing. pnpm copies `file:` dependencies at install time — after rebuilding the ADK, run `rm -rf node_modules && pnpm install` here to pick up the new build.

### Available Scripts

You can run the following scripts from the root directory:

-   `pnpm build`: Builds all packages using `tsup`.
-   `pnpm clean`: Removes `dist` directories from all packages.
-   `pnpm lint`: Checks for code quality and style issues using Biome.
-   `pnpm lint:write`: Automatically fixes linting and formatting issues.
-   `pnpm update:adk`: Updates the `@ainetwork/adk` dependency across all packages (edits `package.json` files only — run `pnpm install` afterwards). Accepts a version, dist-tag or range: `pnpm update:adk 0.8.10`.
-   `pnpm test`: Runs the Jest test suite (`pnpm test path/to/file.test.ts` for a single file).

### Running Examples

The [`examples`](./examples/) directory contains sample agents that demonstrate how to use these providers. Check the `README.md` file in each example directory for specific instructions.

## Publishing

This project uses Lerna to manage versioning and publishing to NPM.

Before publishing, ensure all changes are committed. Then, run the following command:

```bash
pnpm release
```

This builds every package, then runs `lerna publish --no-private`, which prompts for the new version of each changed package (independent mode) and publishes them to the NPM registry. Changes under `examples/` do not trigger a publish.

## License

This project is licensed under the MIT License.
