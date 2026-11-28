# PR Review Copilot

A pull request reviewer built on the Claude Agent SDK. A custom MCP server gives it repo context, and it returns Zod-validated, line-level findings with a risk score. An eval suite measures precision and recall on seeded buggy PRs.

> Status: scaffolded. See [docs/prd.md](docs/prd.md) for scope; the README is completed in Stage B.

## Quick start

```bash
pnpm install
cp .env.example .env   # fill DATABASE_URL and ANTHROPIC_API_KEY_DEMO
pnpm dev
```

`pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm test:e2e`
