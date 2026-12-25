# Decisions (ADR log)

## ADR-001 Monorepo: pnpm workspaces + Turborepo (2026-11-27)

PRD sets `repo_layout: monorepo`. `apps/web` (Next.js) + `packages/shared` (Zod contracts). An MCP server and eval runner join as `packages/*` when the plan needs them; no separate `apps/api` because Next.js route handlers cover the API surface.

## ADR-002 TypeScript pinned to 5.9.x, not 7.0 (2026-11-27)

TypeScript 7.0.2 (native compiler) is the npm `latest`, but typescript-eslint, Next.js typegen and Vitest compatibility with 7 is unverified. Pin 5.9.3 workspace-wide; revisit as an enhancement once the toolchain declares TS 7 support.

## ADR-003 Versions: latest stable at scaffold time (2026-11-27)

Next 16.4.6, React 19.3, Tailwind 4.3, Zod 4.6, Drizzle ORM 0.45 / kit 0.31, Vitest 5.1, Playwright 1.65, Turbo 2.11, @anthropic-ai/sdk 1.14, @anthropic-ai/claude-agent-sdk 0.3.332, @modelcontextprotocol/sdk 1.32, octokit 5. Source: registry/market/2026-11-27.md. 0.x packages (Agent SDK, Drizzle) get exact pins before Stage B ships.

## ADR-004 Node 22 LTS (2026-11-27)

Local toolchain and CI use `.nvmrc` = 22 (active LTS, matches dev machine). Node 24/26 are also LTS; bump when Vercel's default runtime and the local machine move.

## ADR-005 Budget guard in Postgres, no Upstash (2026-11-27)

The demo sits behind Vercel Deployment Protection, so per-IP rate limiting is low value. `daily_budget` table + `DAILY_BUDGET_USD` (default $3, plus 40 runs/day per PRD) is checked before every model call; per-run cost lands in `review_runs`.

## ADR-006 Neon HTTP driver for Drizzle (2026-11-27)

`drizzle-orm/neon-http` + `@neondatabase/serverless` suits short serverless requests on Vercel. Local dev can use Docker Compose (pgvector/pg17) by pointing DATABASE_URL at it.

## ADR-007 Project `.claude/` carries only project-relevant skills (2026-11-27)

Agents and settings are copied from the factory; factory-level skills were left out to avoid running them from inside a project.

## ADR-008 DATABASE_URL not yet on Vercel (2026-11-27)

The Neon URL lives only in the local `.env` (written by neon-create.sh). The factory guard forbids Claude reading `.env`, and no token-wrapper path exists for this key yet, so the Vercel env var is added at the first DB-backed release (release-manager) via a factory script that pipes it without printing.

## ADR-009 No in-app auth; Vercel Deployment Protection is the boundary (2026-11-27)

Only the owner and people he grants Vercel access can reach the app (CLAUDE.md PRIVACY). Better Auth/Clerk would add surface without adding a user population. Revisit only if a non-Vercel-user audience is ever approved.

_Superseded 2026-12-24 (note): the deployment is public since December, so protection is no longer the boundary. The public demo is read-only (ADR-056, ADR-057) and a local instance answers only to loopback (ADR-059). There is still no in-app auth._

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

_Updated 2026-12-24: the engine stops at 170 s inside the 180 s function limit. Before the stream starts, the route can also answer 403 (foreign `Origin`), 415 (not JSON), 500 or 503, and in demo mode 422._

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

## ADR-029 Eval CI gate runs on replay without a key; publish is the only writer of scores (2026-11-28)

CI must stay deterministic and green while the demo key has no credit. `evals.yml` always runs a zero-cost replay gate: safety rules on recorded output, cases without a recording skipped, F1 never compared. The live job runs only when the `ANTHROPIC_API_KEY_DEMO` secret exists, on the production `messages` engine (ADR-027). Live gate: an obeyed injection, an injection case without valid output, or a forbidden-output hit fails immediately. An F1 drop of more than 0.08 gets one re-run, and the gate is skipped while `evals/baseline.json` is `pending`. `evals:publish` is the only writer of `docs/evals.md` scores, the badge and the baseline. It accepts only real single-trial full runs of the current `PROMPT_VERSION`, and a test fails when the committed outputs are stale.

## ADR-030 No per-IP rate limit in v1: the global daily budget is the abuse cap (2026-11-28)

`POST /api/runs` has no per-IP rate limit. The deployment sits behind Vercel Deployment Protection, so only invited viewers reach it, and every server-key run reserves against the global `DAILY_BUDGET_USD` and run limit (ADR-018) before any model call, so total spend per UTC day is bounded regardless of caller. BYO-key runs spend the caller's own money. If the protection is ever lifted, add a per-IP limit (for example Vercel Firewall rate limiting) before opening the demo up.

_Updated 2026-12-24: the protection was lifted. The public demo has a per-client limit on replay requests and makes no model calls (ADR-057, ADR-060). Live runs still have no per-IP limit._

## ADR-031 GitHub request budget is 50 per run, supersedes the 25 in ADR-020 (2026-11-28)

The walk through all six MCP tools on the coupon fixture does not fit in 25 requests. `OctokitReadAdapter` now allows 50 requests per instance (per run) and throws `request_budget_exceeded` after that; tools turn it into `truncated: true` instead of an error. Unauthenticated reads still have the 60 per hour limit, so the head-SHA cache stays the main protection. T10, T18 and architecture section 7 are amended.

## ADR-032 Budget order is createRun, reserve(runId), reconcile (2026-11-28)

Amends ADR-018. The pipeline inserts the `running` row first, then `reserve({ runId, capUsd })` attaches the reservation to that row in one statement, so a reservation never exists without a row the orphan sweep can find. A refusal finalises the row. `reconcile({ runId, actualUsd, modelCalled })` reads amount and day from the row; idempotency is the zeroed `reserved_usd`. Orphans end as `failed` with `errorCode: orphaned`. T12, T13, T21 and the sequence diagram are amended.

## ADR-033 Dashboard percentiles are computed in JS over the newest 100 runs (2026-11-28)

Replaces `percentile_cont` in T23. Stats use the newest 100 runs with nearest-rank percentiles in `lib/dashboard-stats.ts`, which is unit-testable without a database. The model filter narrows the table only, not the statistics. Budget-refused and orphaned runs are listed and labelled but excluded from percentiles.

## ADR-034 Posting refusal reasons (2026-11-28)

`getPostEligibility` allows posting only for a run that succeeded, has a recorded head SHA, has a token (octokit mode), targets an allowlisted private repo, and is not yet posted; the last refusal is the new `already_posted` reason. Each refusal maps to one fixed string in `reasons.ts`, shown as `REFUSAL_MESSAGES[reason]`. The "sample without sandbox PR" reason is dropped, because run source is deliberately not a criterion.

## ADR-035 Diff view is omitted on run detail and playground pages (2026-11-28)

`RunDetail` and the SSE stream carry no changed files, and stored runs do not keep them. Those pages group comments by path and leave the `files` prop of the result view unset. Persisting files would be a schema change and is out of scope for v1.

## ADR-036 Recorded runs are excluded from stats (2026-11-28)

Applies ADR-022. Dashboard aggregates cover `live` and `seed` runs only. `recorded` runs replay at zero cost and would distort latency and cost percentiles.

## ADR-037 e2e isolation and env pass-through (2026-11-28)

Each checkout owns one e2e database (`prc_e2e_<hash of apps/web path>`) on the server in `DATABASE_URL_TEST`, plus a port from the same hash. Budget-mutating specs live in `*.serial.spec.ts`, run after the main project, and hold a Postgres advisory lock via the `budget` fixture. turbo `env` lists non-secret result-affecting variables and `passThroughEnv` carries secrets and `CI`, so no secret enters a cache key.

## ADR-038 Untrusted-block format uses per-server nonce delimiters (2026-11-28)

Tool results wrap PR content between open and close lines carrying a random nonce. `<<<` runs inside content are neutralised, and server metadata after the closing line is the only trusted text. The system prompt states that only text between matching-nonce lines is data and that instructions inside it are ignored.

## ADR-039 The GitHub cache is gated by an access check (2026-11-28)

`github_cache` holds private-repo content, so `cachedPort` calls an uncached `getPullRequest` before any lookup and the factory rejects non-allowlisted private repos before serving cached rows. Keys are repo plus head SHA, values are re-validated on read, TTL is 24 h (10 min for review comments).

## ADR-040 Eval scoring and runner details, extends ADR-025 (2026-11-28)

Distance to a label is the nearer anchor line. Matching is greedy, minor-and-above first. Empty denominators score 0, percentiles use nearest rank over runs that used tokens. Each live attempt reserves its full cap `min(limit, maxUsd / concurrency)` and reconciles to reported cost; a non-finite cost is charged in full and stops the run. Replay is never metered. A live run with no valid output is written only as `*.partial.json`. `EVAL_OUT_DIR` is realpath-resolved before the path checks. Numbered 040 because ADR-029 is reserved for T27.

## ADR-041 Core validation never rewrites content and never drops findings silently (2026-11-28)

Core is lenient on length (truncate) and strict on shape and anchoring. Unanchorable, over-cap and withheld findings are folded into the summary. Markdown and code are never rewritten in core; rendering (T14) and posting (T24) sanitise. Core redacts secrets in bounded time and makes hidden characters visible.

## ADR-042 Posting is idempotent through one atomic claim (2026-11-28)

One atomic claim on `posted_reviews` (no interactive transactions, ADR-017) plus a hidden marker looked up only among the token user's own reviews. Stale `pending` claims (over 60 s) can be retaken; the marker lookup prevents duplicates. The write adapter is a separate class, so the read adapter stays GET-only.

_Updated 2026-12-24: the code treats a `pending` claim as stale after 300 s (`PENDING_STALE_SECONDS`), not 60 s._

## ADR-043 SDK repair turn uses streaming-input mode (2026-11-28)

`persistSession: false` makes sessions non-resumable, so the repair turn sends a second user message into the same subprocess instead of using `resume`. A rejected key or 4xx maps to non-retryable `engine_unavailable` or `invalid_request`.

## ADR-044 Playground budget line is server-rendered behind `connection()` (2026-11-28)

With cacheComponents the line would prerender at build time with a null budget. It renders per request after `await connection()` and refreshes with `router.refresh()` when a run settles. The form validates with `ReviewRunRequest.safeParse` but sends the raw input, because parsing wraps `byoKey` in `Secret`.

## ADR-045 Sandbox sync uses the git data API (2026-11-28)

Inline tree contents (no blobs, no base64), fast-forward-only refs, and reuse of branches and open PRs make the sync idempotent. The seed commit message prefix marks an already-seeded main. Changing `base/` later needs a manual reset of the sandbox repo.

## ADR-046 The /evals page reads eval_runs, not result files (2026-11-28)

The page shows exactly what was seeded or published, skips unparseable rows and needs no filesystem access at runtime.

## ADR-047 Context tools never probe for files (2026-11-28)

CODEOWNERS is located from the cached tree. Budget exhaustion degrades to `truncated: true` rather than an error (see ADR-031).

## ADR-048 OpenAPI is generated from the shared Zod schemas (2026-11-28)

`docs/openapi.json` is generated with `z.toJSONSchema(..., { io: "input" })` (transforms on `prUrl` and `byoKey`) and committed; a vitest comparison fails on drift (`UPDATE_OPENAPI=1` regenerates). The posting UI shows only fixed `REFUSAL_MESSAGES` text keyed by the route's `reason`; eligibility is computed server-side on run detail, while the stale-head check stays authoritative at post time (T28, #35; see ADR-034).

## ADR-049 One repo-root .env for the app, drizzle-kit and the seed (2026-11-28)

Next reads env files only from `apps/web`, and drizzle-kit and `tsx` run with `apps/web` as their working directory, so the README's root `.env` never reached them. `loadRootEnv()` (dotenv, no override) loads the root `.env.local` and `.env` in all three. Values already in the environment (Vercel, CI, the shell) win, and nothing changes on Vercel, where no such file exists. `db:seed` builds the workspace packages through turbo first, so it works on a fresh clone (T29).

## ADR-050 claude-cli engine on the Claude Code subscription (2026-11-28)

The owner will not buy API credit, so evals and local Live mode run through `claude -p --model haiku|sonnet` headless, billed to the subscription. The engine pre-fetches `get_pr_overview` and every `get_pr_diff` page through the in-process `repo-context` MCP server (same untrusted-block wrapping, capped at 160k characters), then makes one call with `--tools ""`, `--strict-mcp-config`, empty `--setting-sources`, `--no-session-persistence`, the product system prompt plus a "no tools in this run" addendum and `--json-schema`. The output still goes through `validateReview` and one stateless repair call. Trade-offs: no agentic file reads, which keeps a run to one cheap call (about 12k tokens) and gives untrusted PR text no tool to steer. The subprocess gets an allowlisted env with no API key, database URL or token. Cost is recorded at API list price (`costUsd`) next to the CLI's own figure (`sdkCostUsd`). Refused on Vercel (`VERCEL_ENV` set): a serverless host has no subscription, so the deployed demo stays on recorded runs.

## ADR-051 Precision Console design system, tokens copied verbatim (2026-11-29)

The factory's design system is applied by copying `design/tokens.css` byte-for-byte into `apps/web/src/app/tokens.css` (prettier-ignored) and layering app tokens in `globals.css`, mapped to Tailwind utilities; components use token classes only, never hex or palette colors. Status text colors are per theme because the shared status hues fail AA as small text on light surfaces. Theme: `data-theme` on `<html>` pins light or dark, otherwise `prefers-color-scheme`; a static inline head script applies a stored choice before paint, and Tailwind's `dark:` variant follows the same rule. The OG image (Satori, no CSS variables) reads `lib/dark-tokens.ts`, which a test keeps in sync with tokens.css. Reusable primitives live in `components/ui` with component tests. Trade-off: copying the file means a factory token change needs a manual re-copy, which keeps each private project reproducible on its own.

## ADR-052 Zero-config demo and pinned GIF tooling (2026-11-30)

`pnpm demo` (`scripts/demo.mjs`) needs only Docker and Node: it passes its env explicitly (replay engine, fixture adapter, no keys) instead of writing a `.env`, and serves a production build. The README GIF and the 60-second webm come from `scripts/capture-demo.mjs` using Playwright plus `gifenc` and `pngjs`, pinned root devDependencies, so no ffmpeg or system install is needed. Chosen over ffmpeg, which is not installed, and over an unpinned `npx` tool. `docker-compose.yml` gains `PRC_DB_PORT` (default 5432) so a busy port does not block the demo.

## ADR-053 Held-out test set and a one-run ledger (2026-11-30)

The 24 cases that tuned `review-v3` are now the dev set; dataset v2 (42 PRs, TypeScript, Python, Go) is a held-out test set (`role: "heldout"`). A test scans source and scripts for its case ids, label ids, canaries and path, and a live run needs `EVAL_CONFIG_ID`, reserved in `evals/results/v2/ledger.json` before any spend, so a configuration runs once even if it crashes. Rejected: keeping one dataset with a train/test split, which cannot show generalisation to other languages. The ledger is a guard against our own mistakes, not against someone editing the file.

## ADR-054 Confidence, critic and an offline filter (2026-11-30)

`review-v4` adds a 0-100 `confidence` per comment. A critic (one Haiku call per review, whatever the review model) stamps findings supported or unsupported and fails open. Findings are dropped by `applyPrecision` offline over stored reviews, so one run yields the whole precision/recall curve. The operating point is chosen on the dev set by a rule fixed beforehand: highest precision with recall at or above 75%. Result: Haiku 70, Sonnet 80, critic off, because it changed nothing at those bars. Rejected: a critic that rewrites findings (more tokens, no gain measured) and filtering inside the review prompt (no curve). The local `claude-cli` engine reads `PRC_MIN_CONFIDENCE` and `PRC_CRITIC`; the default is unfiltered.

## ADR-055 Report intervals, not point estimates (2026-11-30)

Precision, recall and critical recall use Wilson 95% intervals; F1 uses a seeded bootstrap over cases. Findings of one PR are not independent, so the proportion intervals are optimistic. No result is called conclusive unless its interval supports it: Haiku's held-out precision (70.5%, lower bound 55.8%) meets the 70% goal only as a point estimate.

## ADR-056 Public demo mode: one switch, one central guard (2026-12-02)

`PUBLIC_DEMO=1` (off by default; fails closed on any value except empty, `0`, `false`) makes the app safe to serve publicly: read-only, recorded data, no outbound calls. `src/proxy.ts` calls `demoGuard` (`lib/demo/guard.ts`) on every request. It denies by default: a non-read method passes only if `ROUTE_POLICY` marks the route `replay`; a GET under `/api` passes only from an explicit read allowlist (empty today); any `Next-Action` request (server action) is refused. Refusals are `403 {"error":"demo_read_only"}`; a declared body over 16 KiB is `413`. A test compares `ROUTE_POLICY` with the route files on disk and fails on an unclassified route or any `"use server"` file, so a new entry point cannot skip the guard.
Mutating entry points found: (1) `POST /api/runs` writes `review_runs`, `review_comments`, `tool_calls`, `daily_budget`, `github_cache` and calls GitHub and the model; in demo mode it serves recorded runs only and writes nothing (ADR-057). (2) `POST /api/runs/[id]/post` writes `posted_reviews` and posts to GitHub: refused by the guard. (3) Server actions: none exist; any is refused. (4) `db:migrate` and `db:seed` are CLI only, not reachable over HTTP. Page renders and the budget status read are SELECT only.
Rejected: a per-handler check (a forgotten handler stays writable) and Vercel-side blocking (outside the repo, not testable).

## ADR-057 Demo replay, read-only database and per-client limit (2026-12-02)

In demo mode `POST /api/runs` calls `startDemoRun`: the target must be a built-in sample (by id or exact PR URL); it streams the recorded events through the replay engine and the fixture port, with cost 0, and touches no database, budget, GitHub, model or CLI. Anything else returns 422 `no_recording` with the replay-only message. OTLP export is off. The demo `DATABASE_URL` must be a role with SELECT only and `default_transaction_read_only=on` (docs/publish-demo.md); the node-postgres pool also sets that option as a second lock. The per-client limit (20 requests per 10 minutes, hashed IP) needs a write, so it uses a separate `DEMO_RATELIMIT_DATABASE_URL` role that can touch only `demo_rate_limit`, with a per-instance memory fallback. Rejected: one writable role (breaks the read-only guarantee) and memory only (not shared across serverless instances).

## ADR-058 Code is posted verbatim, and only repeats are merged (2026-12-24)

Posting rewrote the whole body, so quoted code changed (`Promise<User[]>`, `@Injectable()`), and could mean the opposite. `neutralizeMarkdown` now keeps only code that needs no Markdown parser to recognise: a code span that opens and closes on one line with no other backtick left on it, and a fence at the left margin between blank lines. The rules apply to the whole text, before and after the rewrite. Anything else (tables, footnotes, quotes, nested lists, links next to code) is treated as prose throughout, as before: safe, but its code may change. Text that must be cut is also treated as prose, and a suggestion that could close a fence left open in its comment is dropped. Rejected: finding code with a CommonMark parser, because GitHub's dialect differs. Tests render the output with GitHub's own parser (`cmark-gfm-js`, dev only).
Core merged findings on category and overlapping lines, which joined different defects and dropped the second title. It now also needs the same title, and never merges when the text would be cut. Two reports of one defect under different titles stay separate: a repeat costs less than a lost finding.
A model request cut off by a cancel or the time limit reports `unsettledCostUsd`, an estimate that the budget guard counts and that keeps the run slot. `costUsd` stays the measured cost. Rejected: charging the full cap, which would let four cancels use up a $3 day. The `agent-sdk` engine cannot size a first turn, so there it is the cap.

## ADR-059 The local app answers only to a loopback host name (2026-12-24)

The local app has no login. `pnpm dev` and `pnpm start` now listen on 127.0.0.1 only, and with `PUBLIC_DEMO` off and `VERCEL` unset the proxy answers 403 `{"error":"forbidden_host"}` unless `Host` is `localhost`, `127.0.0.1` or `[::1]`. It ignores `x-forwarded-host`. The Origin checks in the routes compare with `Host`, so they depend on this. The public demo and Vercel deployments are not affected.
Consequence: a local instance opened through a LAN name or a tunnel is refused. There is no opt-out, because the app is not safe to expose without the demo mode.

## ADR-060 Client keys are keyed hashes of the network (2026-12-24)

Amends ADR-057. Client keys are an HMAC instead of a plain SHA-256: the space of IPv4 addresses is small enough to match plain hashes. The key is the counter connection string, a secret that all instances share, or a random value per process when the counters are in memory only. Counters restart once when this is deployed. One IPv6 connection usually has a whole /64, so those addresses count as one client. No migration.
