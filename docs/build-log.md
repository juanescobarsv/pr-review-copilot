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

## 2026-11-28 Stage B, phase 2: Foundation (T01-T07)

Gate per PR: CI (verify + GitGuardian) -> e2e-verifier (UI PRs) -> code-reviewer + security-reviewer in parallel -> squash merge.

| Task                                    | PR               | Review loops | Notes                                                                                                                    |
| --------------------------------------- | ---------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------ |
| T01 runtime spike                       | #3               | 0            | Outcome C (Messages loop in production): demo key has no credit; $0.00 (ADR-027)                                         |
| T02 shared run contracts                | #2               | 1            | Contract gaps + `byoKey` as `Secret`, bounded inputs                                                                     |
| T03 PR-context contracts                | #4               | 1            | Labels, head-SHA-keyed ports, range anchors, strict SHAs/paths                                                           |
| T04 DB schema, driver, env              | #6 (replaces #5) | 1            | CI Postgres service pulled forward; #5 superseded after GitGuardian flagged a CI test password in an intermediate commit |
| T05 MCP skeleton, fixtures, coupon case | #7               | 1            | Prototype-safe Maps, case id validation, `EvalCase` moved to shared                                                      |
| T06 agent skeleton, replay engine       | #8               | 2            | Recording validation, fixed error messages, stronger contract kit                                                        |
| T07 app shell, telemetry, samples       | #9               | 2            | Export allowlist + context manager (ADR-028); flake fix in `withTestDb`                                                  |

- Blockers raised to the owner: demo Anthropic key has no credit; `GITHUB_TOKEN` missing; PR #5 needs closing (`gh pr close` denied by settings); GitGuardian incident for the CI test password needs resolving as false positive.
- Tooling: `gh pr merge` deny removed from global settings by the owner; the guard still limits merges to the personal folder. Agent worktrees are detached before `gh pr merge --delete-branch` so remote branches get deleted.
