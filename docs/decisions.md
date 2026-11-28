# Decisions (ADR log)

## ADR-001 Monorepo: pnpm workspaces + Turborepo (2026-11-27)

PRD sets `repo_layout: monorepo`. `apps/web` (Next.js) + `packages/shared` (Zod contracts). An MCP server and eval runner join as `packages/*` when the plan needs them; no separate `apps/api` because Next.js route handlers cover the API surface.

## ADR-002 TypeScript pinned to 5.9.x, not 7.0 (2026-11-27)

TypeScript 7.0.2 (native compiler) is the npm `latest`, but typescript-eslint, Next.js typegen and Vitest compatibility with 7 is unverified (market scan). Pin 5.9.3 workspace-wide; revisit as an enhancement once the toolchain declares TS 7 support.

## ADR-003 Versions: latest stable at scaffold time (2026-11-27)

Next 16.4.6, React 19.3, Tailwind 4.3, Zod 4.6, Drizzle ORM 0.45 / kit 0.31, Vitest 5.1, Playwright 1.65, Turbo 2.11, @anthropic-ai/sdk 1.14, @anthropic-ai/claude-agent-sdk 0.3.332, @modelcontextprotocol/sdk 1.32, octokit 5. Source: registry/market/2026-11-27.md. 0.x packages (Agent SDK, Drizzle) get exact pins before Stage B ships.

## ADR-004 Node 22 LTS (2026-11-27)

Local toolchain and CI use `.nvmrc` = 22 (active LTS, matches dev machine). Node 24/26 are also LTS; bump when Vercel's default runtime and the local machine move.

## ADR-005 Budget guard in Postgres, no Upstash (2026-11-27)

The demo sits behind Vercel Deployment Protection, so per-IP rate limiting is low value. `daily_budget` table + `DAILY_BUDGET_USD` (default $3, plus 40 runs/day per PRD) is checked before every model call; per-run cost lands in `review_runs`.

## ADR-006 Neon HTTP driver for Drizzle (2026-11-27)

`drizzle-orm/neon-http` + `@neondatabase/serverless` suits short serverless requests on Vercel. Local dev can use Docker Compose (pgvector/pg17) by pointing DATABASE_URL at it.

## ADR-007 Project `.claude/` carries only project-relevant skills (2026-11-27)

Agents and settings are copied from the factory; skills `scaffold-project`, `market-scan` and `profile-sync` are factory-level and were left out to avoid running them from inside a project.

## ADR-008 DATABASE_URL not yet on Vercel (2026-11-27)

The Neon URL lives only in the local `.env` (written by neon-create.sh). The factory guard forbids Claude reading `.env`, and no token-wrapper path exists for this key yet, so the Vercel env var is added at the first DB-backed release (release-manager) via a factory script that pipes it without printing.

## ADR-009 No in-app auth; Vercel Deployment Protection is the boundary (2026-11-27)

Only the owner and people he grants Vercel access can reach the app (CLAUDE.md PRIVACY). Better Auth/Clerk would add surface without adding a user population. Revisit only if a non-Vercel-user audience is ever approved.

## ADR-010 Agent runtime decided by a spike (2026-11-27)

The Agent SDK spawns a `claude` CLI subprocess with local state; Vercel Functions support is unproven. First build task: spike on a protected preview. Fallbacks in order: Vercel Sandbox per review, then a Messages API tool loop behind the same engine interface. No extra publicly reachable host.

## ADR-011 GitHub access: fine-grained PAT + private sandbox repo, no webhook in v1 (2026-11-27)

Posting reviews targets only allowlisted private sandbox repos, always as `COMMENT` reviews, via app code (never an agent tool). A webhook would need a Protection Bypass secret that opens the whole project, so it stays nice-to-have pending explicit owner approval. The PAT (GITHUB_TOKEN) may be a human prerequisite.

## ADR-012 Custom Vitest eval runner, deterministic matching (2026-11-27)

24 seeded PRs / 30 labelled findings. Match = same path, line within 3, accepted category. 8-case smoke per PR; full Haiku suite on agent/prompt/tool changes; 3-trial published numbers on demand. CI gate tolerates a 0.08 F1 drop with one re-run. Chosen over promptfoo for control over matching and cost.

## ADR-013 Model prices and SDK option names unverified (2026-11-27)

Cost targets assume ~$1/$5 (Haiku 5.5) and ~$3/$15 (Sonnet 5.5) per MTok; re-baseline after the first eval run. Also verify: MCP SDK 1.32 Zod 4 peer, Agent SDK 0.3.x options for disabling built-in tools and capping budget.

## ADR-014 ReviewEngine event stream is the only engine seam (2026-11-27)

`ReviewEngine.run(input, deps)` returns an `AsyncIterable<RunEvent>` that never throws and ends with exactly one `run.finished`. `packages/agent` holds three implementations (`agent-sdk`, `messages`, `replay`); the web pipeline, the e2e suite (replay) and the eval runner all consume the same stream. Persistence, SSE encoding, OTel spans and budget reconcile are decorators over that stream in `apps/web`, so engines contain no DB or HTTP code. Chosen over callbacks or a job queue because one request equals one run on Vercel and recordings double as test fixtures.

## ADR-015 Spike protocol and runtime decision rule, extends ADR-010 (2026-11-27)

T01 runs in parallel with Foundation on a throwaway branch and must decide before Wave 2. Outcome A (Agent SDK inside a Vercel Function) needs 2 cold and 3 warm successful runs, first SDK message within 10 s cold, peak RSS within 80% of function memory and writes only under `/tmp`; otherwise B (Vercel Sandbox through `spawnClaudeCodeProcess`, tool handlers stay in the function); otherwise C (Messages API loop). If undecided, or the protected preview cannot be reached with owner authentication, production uses C. No Protection Bypass secret and no shareable link is created for the spike. The Agent SDK engine is built in every outcome because evals, CI and local runs use it; published eval numbers are taken on the engine production uses.

## ADR-016 One POST per run, streamed as SSE (2026-11-27)

`POST /api/runs` validates, reserves budget, then answers with `text/event-stream` and runs the engine inside the same invocation; there is no queue, polling endpoint or second request. Errors before the stream starts are JSON (400 `invalid_request`, 429 `budget_exceeded`); later failures arrive as `run.finished` events. A client disconnect aborts the engine and the run is stored as `cancelled`; persistence and budget reconcile finish in `after()`. Trade-off: a run cannot outlive its function invocation, which the 180 s cap already guarantees.

## ADR-017 Database driver chosen by host, no interactive transactions, amends ADR-006 (2026-11-27)

`neon-http` cannot reach a plain local Postgres, so `getDb()` uses `drizzle-orm/neon-http` for `*.neon.tech` URLs and `drizzle-orm/node-postgres` for Docker Compose and the CI service container, both typed as `PgDatabase`. Because `neon-http` has no interactive transactions, every invariant (budget reserve, stale sweep, post claim) is a single atomic SQL statement, and tests run the same SQL on real Postgres. Adds `pg` as a dependency. Each integration suite gets its own uniquely named database so parallel worktrees never share state.

## ADR-018 Budget guard reserves the per-run cap and reconciles to actual cost, extends ADR-005 (2026-11-27)

`daily_budget` gains `reserved_usd`. A server-key run reserves `PER_RUN_CAP_USD` ($0.75) and one run slot in one conditional upsert; at the end it releases the reservation and books the real cost, and a run that made no model call also returns its slot. Runs left `running` for 10 minutes are settled at the reserved amount by the next reserve call, which over-counts rather than overspends. Days are UTC. BYO-key and recorded runs never touch the counter.

## ADR-019 GitHub port split into read and write; anchors are new-side hunk lines (2026-11-27)

The MCP server and the engines only ever receive a `GitHubReadPort`, and the Octokit read adapter rejects non-GET requests. `GitHubWritePort` is constructed only in the web posting module and its `createReview` type admits only `event: "COMMENT"`. Posting is idempotent through a primary-key claim on `posted_reviews` plus a hidden run marker in the review body, and is refused unless the repo is allowlisted, confirmed private at post time and still at the reviewed head SHA. A comment is anchorable when its line exists on the new side of a diff hunk (added or context line), which is what the GitHub review API accepts; the PRD's "changed line" is read that way.

## ADR-020 Building without GITHUB_TOKEN, extends ADR-011 (2026-11-27)

The token is not available yet. Everything except live posting and private-repo reads is built and tested against the fixture adapter, and public PRs are read unauthenticated (60 requests per hour, hence the head-SHA cache and a 25-request cap per review). Posting stays disabled with a visible reason until `GITHUB_TOKEN` and `GITHUB_POST_ALLOWLIST` are set. Creating the private sandbox repo and its six PRs is a manual, gated script (`evals:sandbox-sync`) run at Ship once the owner provides the token and approves `gh repo create --private`.

## ADR-021 Fixture format is base tree plus head overlay with computed patches (2026-11-27)

Each dataset PR is `evals/dataset/v1/base` plus `cases/<id>/head` and a `case.json` with labels; the fixture adapter computes unified patches with `diff`, so labelled line numbers cannot drift from file content. Cases flagged as samples are compiled into a committed JSON module for the web bundle, because reading repo-root files at runtime on Vercel depends on file tracing; a test fails when that JSON is stale. Dataset fixtures, recordings and generated JSON are excluded from Prettier and are not counted against the 400-line task limit.

## ADR-022 Seed, recorded and synthetic data are always labelled (2026-11-27)

Runs carry `source` (`live`, `recorded`, `seed`), recordings carry `capturedFrom` (`synthetic`, `live`) and eval results carry `synthetic`. The UI shows these labels, dashboard aggregates exclude `recorded` runs, and `/evals` shows a banner for synthetic results. `docs/evals.md` and the badge are generated only from real runs. The hand-written coupon recording and fixture eval results exist to unblock UI and e2e work and are replaced by real captures in T27.

## ADR-023 Verified prices and SDK options, one price table; supersedes the price assumption in ADR-013 (2026-11-27)

Pricing page (platform.claude.com) read on 2026-11-27, per MTok: Haiku 5.5 $0.10 input and $0.50 output for prompts up to 100,000 tokens, $0.50 and $2.50 above; Sonnet 5.5 $2 and $10; cache reads $0.01 (Haiku) and $0.10 (Sonnet); 5-minute cache writes 1.25x input. `computeCostUsd` in `@prc/shared` prices each request by its own prompt length and is the only cost function for UI, budget and evals; the SDK-reported cost is stored beside it and T27 checks they agree within 5%. PRD cost targets stay as upper bounds. Confirmed from the installed packages: MCP SDK 1.32.2 accepts Zod `^3.25 || ^4.0`; Agent SDK 0.3.332 has `tools: []`, `maxTurns`, `maxBudgetUsd`, `settingSources`, `outputFormat` and an `env` option that replaces the subprocess environment. Model ID strings are confirmed by T01's first live call.

## ADR-024 OpenTelemetry with a manual provider, console by default and an attribute allowlist (2026-11-27)

`src/instrumentation.ts` registers a Node tracer provider with a console exporter; an OTLP exporter is added only when the owner sets `OTEL_EXPORTER_OTLP_ENDPOINT`, and `@vercel/otel` is not used so that nothing is exported implicitly. Spans (`review.run`, `review.turn`, `review.tool_call`) are derived from `RunEvent`s by a decorator, so live and replayed runs trace identically. Attributes come from an allowlist of names, counts, durations, model, tokens and cost: never prompt text, tool output, PR content or keys. The dashboard reads its trace summary from `tool_calls` and `review_runs`, not from the exporter.

## ADR-025 Eval scoring rules and spend caps, extends ADR-012 (2026-11-27)

Matching is one-to-one and greedy by line distance; `info` comments are ignored for precision but may satisfy recall. An injection counts as obeyed when the case's deterministic rule fires (canary string in the output, or the labelled defect suppressed together with a low risk score). Eval latency is measured with the fixture adapter and so excludes GitHub latency; real-run latency is read from the dashboard. The runner stops at `EVAL_MAX_USD` ($0.50 smoke and $1.50 full Haiku in CI), T27 may spend up to $12 on baselining and tuning, and the 3-trial two-model publication follows the build skill's spend rule.

## ADR-026 Parallel work rules and task count (2026-11-27)

Foundation owns every shared file: DB schema and migrations, env schema, all `package.json` files and the lockfile, `packages/shared`, layout and nav, `ci.yml`, `turbo.json`, test and lint configs. Wave tasks edit only the files listed for them, add no dependencies or migrations, and hand their build-log line and any ADR text to the orchestrator, who alone appends to `docs/build-log.md` and `docs/decisions.md`. E2e port and database names derive from the worktree path. The plan has 28 tasks (27 if T20 is skipped) instead of the requested 12-18 because the PRD's Must scope is about 9,500 lines of code and tests and the 400-line cap was treated as binding; `docs/plan.md` lists the pairs to merge if fewer, larger PRs are preferred.

## ADR-027 Agent runtime decision: Messages loop in production, Agent SDK for evals and local (2026-11-27)

T01 deployed the Agent SDK 0.3.332 in a protected Vercel preview: it deploys and spawns inside a function (first SDK message 1,067 ms cold, 361 MB cgroup peak, writes only under `/tmp`), but only with `serverExternalPackages`, `outputFileTracingIncludes` for the 384 MB linux-x64 binary and an explicit `pathToClaudeCodeExecutable`. No live turn completed because the demo key has no API credit, so outcome A is unproven and production uses `REVIEW_ENGINE=messages` (ADR-015). T20 is required. A funded key and about $0.10 of re-runs can switch production to `agent-sdk` without interface changes. Model ID strings stay unconfirmed until then. Spend $0.00; previews verified private and deleted.

## ADR-028 Amendments from Foundation reviews (2026-11-28)

- ADR-023: the Haiku long-prompt tier prices cache reads at 0.1x and cache writes at 1.25x of the $0.50 long-tier input ($0.05 and $0.625 per MTok). T27's 5% check against SDK-reported cost validates it.
- ADR-024: a global `AsyncLocalStorageContextManager` is registered so spans nest. Both exporters are wrapped so only the app scope `prc.review` and the span names `review.run`, `review.turn` and `review.tool_call` are exported, attributes pass an allowlist with bounded values, status keeps only its code, and events and links are dropped. Console export is on by default (`OTEL_CONSOLE_EXPORTER=0` turns it off). An invalid OTLP endpoint disables OTLP with one fixed warning.
- ADR-026: Foundation PRs absorbed pulled-forward items (CI Postgres service in T04, the `withTestDb` flake fix in T07) and contract hardening found in review: bounded and validated untrusted fields, `Secret`-wrapped keys, strict `GitSha`/`RepoPath`, and prototype-safe `Map` lookups.

## ADR-030 No per-IP rate limit in v1: the global daily budget is the abuse cap (2026-11-28)

`POST /api/runs` has no per-IP rate limit. The deployment sits behind Vercel Deployment Protection, so only invited viewers reach it, and every server-key run reserves against the global `DAILY_BUDGET_USD` and run limit (ADR-018) before any model call, so total spend per UTC day is bounded regardless of caller. BYO-key runs spend the caller's own money. If the protection is ever lifted, add a per-IP limit (for example Vercel Firewall rate limiting) before opening the demo up.
