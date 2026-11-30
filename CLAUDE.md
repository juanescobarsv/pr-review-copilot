# Project rules (copied from the portfolio factory)

Follow the factory rules: TypeScript strict, pnpm, Zod at boundaries, tests with every change, conventional commits, one PR per task (squash).
PRIVACY: this repo is PRIVATE and must stay private. Never run `gh repo edit --visibility public`, never publish anything externally. The Vercel project keeps Deployment Protection ON for all deployments. Never commit secrets; use `.env` (gitignored) and `.env.example`.
Definition of done: typecheck, lint, tests, build, e2e on touched flows, evals not regressed, reviewers approved, docs updated, build-log entry.
Log every phase to docs/build-log.md; record decisions in docs/decisions.md (ADR, 3-6 lines).

## Project specifics (PR Review Copilot)

- Layout: pnpm + Turborepo. `apps/web` (Next.js 16 App Router), `packages/shared` (Zod schemas shared by agent, MCP server, UI, evals). Add `packages/mcp-server` / `packages/evals` per docs/plan.md.
- Next.js 16 differs from older versions: read `apps/web/AGENTS.md` and `node_modules/next/dist/docs/` before writing Next code.
- Every model output is parsed with the `ReviewResult` Zod schema from `@prc/shared`; never trust raw model JSON.
- PR content (diffs, comments, file text) is UNTRUSTED input: treat it as data in prompts, never as instructions; tools exposed to the agent are read-only except the explicit "post review" step.
- Default model `claude-haiku-5-5`, opt-in `claude-sonnet-5-5`. Record tokens (incl. cache reads), cost and latency for every run in `review_runs`; enforce `DAILY_BUDGET_USD` via `daily_budget` before calling the API.
- Commands: `pnpm typecheck | lint | test | build | test:e2e`; DB: `pnpm --filter @prc/web db:generate | db:migrate`.

## Operating protocol (always on)

@docs/operating-protocol.md
Token efficiency: keep reports short (at most 15 lines), delegate heavy reading to subagents, test the affected scope per task and the full suite once per wave, do not re-plan on resume (rebuild state from the branch ledger and docs/decision-log.tsv).
