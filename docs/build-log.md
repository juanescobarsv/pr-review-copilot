# Build log

## 2026-11-27 Stage A: scaffold

- market-scan (market-researcher, sonnet): registry/market/2026-11-27.md; versions confirmed.
- PRD (architect, fable): prds/01-pr-review-copilot.md expanded, status ready; copied to docs/prd.md.
- Repo: pnpm + Turborepo; apps/web via create-next-app 16.4.6; packages/shared with Zod contracts (ReviewComment, ReviewResult, PullRequestRef, parsePullRequestUrl).
- Tooling: ESLint (flat), Prettier, Vitest + v8 coverage, Testing Library, Playwright (+ MCP in .mcp.json), Drizzle (review_runs, daily_budget), Zod env validation.
- Gates: typecheck ✓, lint ✓, unit tests 11/11 ✓, build ✓, e2e 1/1 ✓, prettier ✓.
- Env: ANTHROPIC_API_KEY_DEMO injected; Neon project created (DATABASE_URL in local .env only).
- Vercel: project created, rootDirectory apps/web, ssoProtection all; scaffold deployed; verify-private PASS (302 to Vercel login) on production and deployment URLs.
- Fixes: `LayoutProps` needs `next typegen` before `tsc`; ProcessEnv typing in env tests; TS 7 downgraded to 5.9 (ADR-002).

## 2026-11-27 Stage B, phase 1: plan

- architect (fable, ~35 min): docs/architecture.md, docs/plan.md (28 tasks: T01 spike, T02-T08 Foundation, Waves 1-4), ADR-014..026.
- Deviation: 28 tasks instead of 8-20, because Must scope is ~9.5k lines and the <=400-line cap wins (ADR-026).
- Preflight: Vercel/Neon/Anthropic OK; GITHUB_TOKEN missing, so live posting and private-repo reads wait for it (ADR-020).
- Branch protection is unavailable on the private free-plan repo; the orchestrator merges only on green `gh pr checks`.
