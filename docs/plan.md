# Plan: PR Review Copilot (Stage B)

Read with `docs/architecture.md` (seams, schema, trust boundaries) and `docs/decisions.md` (ADR-014 to ADR-026).

## Conventions

- One task = one branch = one squashed PR. Definition of done is the one in CLAUDE.md (typecheck, lint, tests, build, e2e on touched flows, evals not regressed, reviewers approved).
- Estimates are hand-written source plus test lines. The lockfile, Drizzle snapshots, dataset fixtures, recordings and other generated JSON are data and are not counted (ADR-021).
- Before writing any Next.js code read `apps/web/AGENTS.md` and the guides under `apps/web/node_modules/next/dist/docs/` (Next 16.4.6 with `cacheComponents: true`; see architecture section 7).
- Owners are `implementer` and `eval-engineer`. `test-engineer` has no build task; it is used in Harden and whenever a PR misses its coverage threshold.
- Task count: 28 (27 if T20 is skipped). The brief asked for 12-18 tasks of at most about 400 lines each. The PRD's Must scope is about 9,500 lines of code and tests, so both cannot hold; the size cap was kept (ADR-026). The merge map at the end shows how to reach 18 PRs if larger diffs are acceptable.

## Task summary

| ID  | Title                                        | Owner         | Wave | Deps               | Lines      |
| --- | -------------------------------------------- | ------------- | ---- | ------------------ | ---------- |
| T01 | Agent runtime spike (ADR-010)                | implementer   | S    | none               | 150        |
| T02 | Shared run contracts                         | implementer   | F    | none               | 380        |
| T03 | Shared PR-context contracts                  | implementer   | F    | T02                | 370        |
| T04 | Database schema, driver, env                 | implementer   | F    | T02                | 400        |
| T05 | MCP skeleton, fixture adapter, dataset base  | implementer   | F    | T03                | 390        |
| T06 | Agent skeleton, engine factory, ReplayEngine | implementer   | F    | T03, T05           | 400        |
| T07 | App shell, noindex, OTel, samples module     | implementer   | F    | T04, T05, T06      | 340        |
| T08 | Seed, e2e harness, CI, eval contracts        | implementer   | F    | T04, T07           | 400        |
| T09 | MCP server core and PR tools                 | implementer   | 1    | T03, T05           | 400        |
| T10 | Octokit adapter, cache, port factory         | implementer   | 1    | T03, T04, T05      | 400        |
| T11 | Engine core: prompt, validation, repair      | implementer   | 1    | T03, T06           | 400        |
| T12 | Budget guard                                 | implementer   | 1    | T04                | 330        |
| T13 | Run store, spans, SSE encoding               | implementer   | 1    | T04, T07           | 400        |
| T14 | Review result components                     | implementer   | 1    | T03                | 390        |
| T15 | Eval scoring and runner                      | eval-engineer | 1    | T05, T06, T08      | 400        |
| T16 | Dataset v1 part A, validator                 | eval-engineer | 1    | T05, T08           | 100 + data |
| T17 | Dataset v1 part B, sandbox sync script       | eval-engineer | 2    | T16                | 120 + data |
| T18 | MCP context tools, stdio entry               | implementer   | 2    | T09                | 380        |
| T19 | Agent SDK engine adapter                     | implementer   | 2    | T01, T09, T11      | 370        |
| T20 | Fallback runtime (conditional)               | implementer   | 2    | T01, T09, T11      | 350        |
| T21 | Run pipeline, POST /api/runs                 | implementer   | 2    | T06, T10, T12, T13 | 400        |
| T22 | Run stream client, trace components          | implementer   | 2    | T02                | 380        |
| T23 | Dashboard                                    | implementer   | 2    | T08                | 390        |
| T24 | Posting server                               | implementer   | 2    | T10, T13           | 390        |
| T25 | Playground page, e2e flow 1                  | implementer   | 3    | T14, T21, T22      | 380        |
| T26 | Run detail and /evals pages, e2e flow 3      | implementer   | 3    | T13, T14, T22, T23 | 390        |
| T27 | Eval baseline, CI gate, badge, recording     | eval-engineer | 3    | T15 to T19 (T20)   | 340        |
| T28 | Posting UI, e2e flow 2, OpenAPI              | implementer   | 4    | T24, T25, T26      | 350        |

Wave S is the spike track (starts at once, in parallel with Foundation). Wave F is Foundation (sequential, one implementer, merged before fan-out). T01's 150 lines are throwaway code that is not merged.

```mermaid
flowchart LR
  T01["T01 spike"]
  subgraph F["Foundation (sequential)"]
    direction LR
    T02 --> T03 --> T04 --> T05 --> T06 --> T07 --> T08
  end
  subgraph W1["Wave 1"]
    T09
    T10
    T11
    T12
    T13
    T14
    T15
    T16
  end
  subgraph W2["Wave 2"]
    T17
    T18
    T19
    T20
    T21
    T22
    T23
    T24
  end
  subgraph W3["Wave 3"]
    T25
    T26
    T27
  end
  subgraph W4["Wave 4"]
    T28
  end
  T08 --> W1
  T16 --> T17
  T09 --> T18
  T01 --> T19
  T09 --> T19
  T11 --> T19
  T01 -.-> T20
  T09 -.-> T20
  T11 -.-> T20
  T10 --> T21
  T12 --> T21
  T13 --> T21
  T08 --> T22
  T08 --> T23
  T10 --> T24
  T13 --> T24
  T14 --> T25
  T21 --> T25
  T22 --> T25
  T13 --> T26
  T14 --> T26
  T22 --> T26
  T23 --> T26
  T15 --> T27
  T17 --> T27
  T18 --> T27
  T19 --> T27
  T20 -.-> T27
  T24 --> T28
  T25 --> T28
  T26 --> T28
```

## Rules for parallel work

- No wave task starts before T08 is merged. Each wave is merged and integrated before the next one starts. T22 and T23 depend only on Foundation and may be pulled into Wave 1 if a slot is free.
- Foundation-owned files that wave tasks must not edit: `apps/web/src/db/schema.ts` and `apps/web/drizzle/**`, `apps/web/src/lib/env.ts`, `.env.example`, every `package.json` and `pnpm-lock.yaml`, `packages/shared/src/**`, `apps/web/src/app/layout.tsx`, `apps/web/src/components/nav.tsx`, `.github/workflows/ci.yml`, `turbo.json`, `.prettierignore`, ESLint configs, `apps/web/vitest.config.ts`, `apps/web/playwright.config.ts`, `apps/web/e2e/global-setup.ts`, `apps/web/e2e/support/**`.
- Dependencies are installed in Foundation: `pg` (T04); `diff` (T05); Agent SDK with an exact pin, Anthropic SDK and MCP SDK in `packages/agent` (T06); OpenTelemetry packages, `react-markdown` and `tsx` (T07). Package scripts are declared up front and fail until their task lands. A wave task that needs a new dependency, env variable or column stops and asks the orchestrator, who lands it as one serialized change on main.
- `docs/build-log.md` and `docs/decisions.md` are appended only by the orchestrator at merge time; tasks put their log line and any ADR text in the PR description. Exception: T01 edits `docs/architecture.md` section 7.
- Planned hand-overs (never two editors in the same wave):
  - `packages/mcp-server/src/index.ts`: T05 creates, T09 extends. `packages/mcp-server/src/tools/registry.ts`: T09 creates, T18 extends.
  - `packages/mcp-server/src/github/index.ts`: T05 creates, T10 extends.
  - `packages/agent/src/engines/agent-sdk.ts` and `engines/messages.ts`: T06 stubs, T19 and T20 implement.
  - `packages/agent/src/core/**`: T06 placeholder, T11 implements, T27 tunes `prompt.ts`.
  - `apps/web/src/components/posting/post-review-panel.tsx`: T14 stub with final props, T25 and T26 mount it, T28 implements it.
  - Page files: T07 stubs, then `page.tsx` (T23), `playground/**` (T25), `runs/[id]/**` and `evals/**` (T26).
  - `apps/web/next.config.ts`: T07, then T21 only. `apps/web/e2e/home.spec.ts`: T08, then T23 only.
  - `apps/web/src/server/samples/recordings/**`: T07 synthetic, T27 real capture.
  - `evals/dataset/v1/dataset.json`: T05, then T17. Label fixes in `case.json`: T27 only.
  - Coverage thresholds: `packages/shared/vitest.config.ts` (T03), `packages/mcp-server/vitest.config.ts` (T18), `packages/agent/vitest.config.ts` (T19).
- Tests that need Postgres use `withTestDb()`. e2e uses the replay engine and the fixture adapter only. No test or CI job other than `evals.yml` calls the Anthropic API, and nothing in tests or CI calls the live GitHub API.

## Track S: runtime spike

### T01 Agent runtime spike (ADR-010)

- **Owner:** implementer. **Wave:** S, parallel with Foundation. **Deps:** none. **Est.:** about 150 throwaway lines, not merged.
- **Touches:** branch `spike/agent-runtime` (deleted afterwards): `apps/web/src/app/api/spike/agent/route.ts`, `apps/web/next.config.ts`. The merged PR contains only `docs/architecture.md` section 7; the ADR text goes to the orchestrator.
- **Acceptance:**
  - The route runs `query()` with `tools: []`, an in-process stub `repo-context` server with one tool, `settingSources: []`, `strictMcpConfig`, `persistSession: false`, auto-memory off, temp `cwd` and config dir under `/tmp`, an explicit `env` allowlist, `maxTurns: 3`, `maxBudgetUsd: 0.05`, a JSON-schema `outputFormat` and model `claude-haiku-5-5`. It returns measurements as JSON (spawn ms, first SDK message ms, total ms, peak RSS, turns, SDK cost, tool called, structured output valid) and does not call `serverEnv()` (no `DATABASE_URL` on Vercel yet, ADR-008).
  - Step 1 is a local production build. Step 2 is a protected preview deploy: `verify-private.sh` passes on the preview URL and the route is invoked only through an owner-authenticated channel. No Protection Bypass secret and no shareable link is created.
  - Outcome A (Agent SDK inside a Vercel Function) requires all of: the deploy succeeds with the SDK and its Linux binary inside the function; 2 cold and 3 warm invocations succeed with one tool call and schema-valid output; first SDK message <= 10 s cold and <= 3 s warm; peak RSS <= 80% of function memory; writes only under `/tmp`.
  - If A fails, test outcome B (Vercel Sandbox per review through `spawnClaudeCodeProcess`, tool handlers and GitHub token stay in the function, no exposed port, startup <= 15 s). Otherwise outcome C (Messages API loop).
  - Deadline: the decision is recorded before Wave 2 starts. If undecided, or the preview cannot be reached with owner authentication, record outcome C for production; the Agent SDK stays the eval and local engine.
  - Output: ADR text "Agent runtime decision" with the measurement table, the production `REVIEW_ENGINE` value, the required `next.config.ts` and Vercel settings, confirmation of both model ID strings by a live call, and the scope of T20. Total spend <= $0.50.
- **Flows/evals:** none directly; decides the production engine for flow 1 and the engine T27 measures.

## Foundation (sequential, one implementer)

### T02 Shared run contracts

- **Owner:** implementer. **Wave:** F. **Deps:** none. **Est.:** about 380 lines (260 src, 120 test).
- **Touches:** `packages/shared/src/{models.ts,run.ts,pr.ts,events.ts,api.ts,secret.ts,index.ts}` and tests.
- **Acceptance:**
  - `ModelId` is `claude-haiku-5-5` or `claude-sonnet-5-5`; `MODEL_PRICES` matches ADR-023 including the Haiku tier above 100,000 prompt tokens; `computeCostUsd(model, perRequestUsage[])` is tested per tier and for cache reads and writes; `cacheReadShare(usage)` exists.
  - `RunStatus`, `KeySource`, `RunSource`, `EngineKind`, `TokenUsage`, `RunLimits` (defaults 12 turns, $0.75, 180 s), `RunErrorCode` and `ChangedFile` are exported with the values in architecture sections 4 and 6.
  - `RunEvent` is a discriminated union of `run.started`, `pr.loaded`, `status`, `tool.started`, `tool.finished`, `usage`, `result`, `run.finished`, each with `t`; round-trip tests cover every variant and an unknown `type` fails.
  - `ReviewRunRequest` accepts exactly one of `prUrl` (must pass `parsePullRequestUrl`) or `sampleId`, requires `byoKey` if and only if `keySource` is `byo`, and has `mode` `live` or `recorded`. `RunSummary`, `RunDetail`, `BudgetStatus`, `PostReviewRequest`, `PostReviewResponse` and `ApiError` are exported.
  - `Secret` never reveals its value through `JSON.stringify`, `String()` or `util.inspect` (tested).
- **Flows/evals:** contracts for all three flows.

### T03 Shared PR-context contracts

- **Owner:** implementer. **Wave:** F. **Deps:** T02. **Est.:** about 370 lines (240 src, 130 test).
- **Touches:** `packages/shared/src/{github.ts,diff.ts,engine.ts,index.ts}`, `packages/shared/vitest.config.ts`.
- **Acceptance:**
  - `GitHubReadPort` (`getPullRequest`, `listChangedFiles`, `getTree`, `getFileContent`, `listReviewComments`, `listCommitAuthors`) and `GitHubWritePort` (`findReviewByMarker`, `createReview` whose `event` type is the literal `"COMMENT"`) have Zod schemas for every returned shape; `GitHubError` has codes `not_found`, `forbidden`, `rate_limited` (with `resetAt`), `unprocessable`, `request_budget_exceeded`, `network`.
  - `parsePatch` returns hunks with old and new line numbers; `buildDiffIndex(files).isAnchorable(path, line)` is true for added and context lines on the new side (ADR-019); tests cover multi-hunk, added, deleted, renamed and no-newline-at-EOF patches.
  - `ReviewEngine`, `ReviewEngineInput` and `ReviewEngineDeps` match architecture section 4 exactly.
  - `pnpm --filter @prc/shared test` enforces coverage >= 80%.
- **Flows/evals:** anchor rule used by flow 2 and by eval matching.

### T04 Database schema, driver, env

- **Owner:** implementer. **Wave:** F. **Deps:** T02. **Est.:** about 400 lines (295 src, 105 test).
- **Touches:** `apps/web/src/db/{schema.ts,client.ts,test-db.ts}`, `apps/web/drizzle/**` (generated), `apps/web/src/lib/env.ts` and its test, `.env.example`, `apps/web/package.json`, `apps/web/eslint.config.mjs`, `apps/web/vitest.config.ts`, `turbo.json`.
- **Acceptance:**
  - The seven tables of architecture section 6 exist in one generated migration that applies cleanly to an empty Postgres 17 with `pnpm --filter @prc/web db:migrate`.
  - `getDb()` uses `neon-http` for `*.neon.tech` hosts and `node-postgres` otherwise, typed as the common `PgDatabase`; a lint rule forbids `db.transaction` (ADR-017). `drizzle-orm` gets an exact pin.
  - `withTestDb()` creates a uniquely named database, migrates it and drops it afterwards; database suites skip locally without `DATABASE_URL_TEST` and fail in CI without it. Vitest runs `src/server/**` and `src/db/**` tests in the Node environment (jsdom stays for components), and `turbo.json` passes `DATABASE_URL_TEST` through to tests.
  - `serverEnv()` validates every variable of architecture section 7 with its default; `GITHUB_TOKEN` is optional; `REVIEW_ENGINE=replay` is rejected when `VERCEL_ENV=production`; `.env.example` lists every variable.
- **Flows/evals:** persistence for all flows.

### T05 MCP skeleton, fixture adapter, dataset base

- **Owner:** implementer. **Wave:** F. **Deps:** T03. **Est.:** about 390 lines (290 src, 100 test) plus data.
- **Touches:** `packages/mcp-server/**` (package with all dependencies, scripts and `exports` for `.` and `./github`), `src/github/{fixture.ts,fixture-fs.ts,index.ts}`, `src/index.ts`, `evals/dataset/v1/{README.md,dataset.json,base/**,cases/coupon-redemption/**}`, `.prettierignore`.
- **Acceptance:**
  - `FixtureGitHubAdapter` implements `GitHubReadPort` from an in-memory `PrFixture` (Zod schema); patches are computed from base and head trees with `diff`; head and base SHAs are deterministic content hashes; unknown PRs throw `GitHubError` `not_found`.
  - `loadFixtureDir` builds a fixture from `base/` plus `cases/<id>/head/` and `case.json`.
  - `evals/dataset/v1/base` is a small TypeScript order service (about 12 files). `cases/coupon-redemption` adds about 120 changed lines with the three defects of the PRD demo script (`critical` security, `major` bug, `minor` test), two past review comments and a CODEOWNERS entry, and is flagged `sample`, `smoke` and `sandbox`; `dataset.json` records the expected totals with `complete: false`.
  - Tests on the coupon case: all three labels are anchorable in the computed diff; `head` and `base` contents differ as expected.
  - `.prettierignore` lists `evals/dataset/`, `evals/results/`, `apps/web/src/server/samples/`, `docs/openapi.json` and `docs/badges/`, so formatting can never shift labelled lines or generated files.
- **Flows/evals:** seeded sample for flow 1; first dataset case.

### T06 Agent skeleton, engine factory, ReplayEngine

- **Owner:** implementer. **Wave:** F. **Deps:** T03, T05. **Est.:** about 400 lines (300 src, 100 test).
- **Touches:** `packages/agent/**` (package with `exports` for `.` and `./core`), `src/{factory.ts,replay.ts,recording.ts,index.ts}`, `src/engines/{agent-sdk.ts,messages.ts}` (stubs), `src/core/index.ts` (placeholder), `src/testing/contract.ts`, `packages/evals/**` (package skeleton, both Vitest configs, all scripts declared).
- **Acceptance:**
  - `createEngine(kind)` returns the engine for `agent-sdk`, `messages` or `replay`; the two live engines are stubs that yield one `run.finished` with `failed` and `engine_unavailable`.
  - `Recording` schema: `meta` (sample id, model, engine, `capturedFrom` `synthetic` or `live`, captured date) and engine-level `events`. `ReplayEngine` replays them in order with a `speed` option (0 means no delay) and honours `signal`.
  - `engineContract(makeEngine)` asserts the rules of architecture section 4 and passes for `ReplayEngine`.
  - `packages/agent` and `packages/evals` build, lint and typecheck in the Turborepo pipeline.
- **Flows/evals:** the seam for flow 1 e2e and for the eval runner.

### T07 App shell, noindex, OTel, samples module

- **Owner:** implementer. **Wave:** F. **Deps:** T04, T05, T06. **Est.:** about 340 lines (250 src, 90 test).
- **Touches:** `apps/web/src/app/{layout.tsx,not-found.tsx,page.tsx,playground/page.tsx,runs/[id]/page.tsx,evals/page.tsx}` (stubs), `apps/web/src/components/nav.tsx`, `apps/web/next.config.ts`, `apps/web/src/instrumentation.ts`, `apps/web/src/server/telemetry/tracer.ts`, `apps/web/src/server/samples/**`, `apps/web/scripts/build-samples.ts`, `apps/web/package.json`.
- **Acceptance:**
  - Every page renders inside the shell with nav links to `/`, `/playground` and `/evals`; unknown routes render the 404 page; all responses carry `X-Robots-Tag: noindex, nofollow` and the robots metadata stays `index: false`.
  - `instrumentation.ts` registers a Node tracer provider with a console exporter; an OTLP exporter is added only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (unit test on the factory, ADR-024).
  - `listSamples()` and `getSample(id)` return fixtures and recordings from statically imported JSON (no `fs` at runtime); a test rebuilds the samples JSON in memory and fails if the committed file is stale.
  - The synthetic coupon recording parses as `Recording` with `capturedFrom: "synthetic"`; an invariant test requires >= 3 tool calls and a `critical` comment that matches the coupon label and anchors in its diff.
  - `pnpm build` succeeds without a reachable database.
- **Flows/evals:** shell for all flows; recorded run for flow 1.

### T08 Seed, e2e harness, CI, eval contracts

- **Owner:** implementer. **Wave:** F. **Deps:** T04, T07. **Est.:** about 400 lines (290 src, 110 test) plus data.
- **Touches:** `packages/shared/src/evals.ts`, `apps/web/src/db/{seed.ts,seed-data/**}`, `evals/results/fixture/**`, `apps/web/playwright.config.ts`, `apps/web/e2e/{global-setup.ts,support/db.ts,home.spec.ts}`, `.github/workflows/ci.yml`, `turbo.json`, `docker-compose.yml`, `apps/web/package.json`.
- **Acceptance:**
  - `EvalCase`, `EvalLabel`, `EvalCaseResult` and `EvalRunSummary` (every row of the PRD success table) are exported with tests.
  - `pnpm --filter @prc/web db:seed` is idempotent and loads 12 runs with `source = seed` (both models; statuses `succeeded`, `failed`, `capped`; one public repo; one private repo outside the allowlist; one coupon run at the current fixture head SHA; one coupon run with a stale head SHA) with comments and tool calls, plus one eval run per model from `evals/results` (prefers `v1`, falls back to `fixture` flagged `synthetic`).
  - Playwright `globalSetup` migrates and seeds a database whose name, like the server port, derives from the worktree path; `e2e/support/db.ts` exposes `getRun`, `getBudget` and `setBudget`; budget-mutating specs run in a serial project after the main one.
  - CI runs Postgres 17 as a service with `DATABASE_URL`, `DATABASE_URL_TEST`, `REVIEW_ENGINE=replay`, `GITHUB_ADAPTER=fixture`, a placeholder model key and the fixture allowlist; `turbo.json` passes through every variable that tests, e2e and evals read; typecheck, lint, test, build, format check and e2e are green.
- **Flows/evals:** seeded data for flows 2 and 3 and for the demo script.

## Wave 1 (parallel)

### T09 MCP server core and PR tools

- **Owner:** implementer. **Wave:** 1. **Deps:** T03, T05. **Est.:** about 400 lines (250 src, 150 test).
- **Touches:** `packages/mcp-server/src/{server.ts,untrusted.ts,scope.ts,paths.ts,index.ts}`, `src/tools/{registry.ts,get-pr-overview.ts,get-pr-diff.ts,get-file-content.ts}`.
- **Acceptance:**
  - `createRepoContextServer({ github, pr, headSha })` returns an MCP server named `repo-context`, bound to one PR, that registers the tools in `tools/registry.ts`; tool inputs are Zod schemas without `owner` or `repo` fields.
  - `get_pr_overview` (body <= 4,000 chars; files with status, additions, deletions, `generated` flag), `get_pr_diff` (`paths` <= 10, `contextLines` 0-10 default 3, <= 30 KB per call with `nextCursor`, new-file line numbers) and `get_file_content` (`ref` head or base, <= 400 lines per call, line-numbered) match the PRD table against the coupon fixture.
  - Every tool result is wrapped by `wrapUntrusted` in a block delimited with a per-server random nonce; content containing the closing delimiter cannot end the block (test).
  - Paths outside the PR tree, absolute paths and paths with `..` are rejected with a tool error and no GitHub call.
  - `selectReviewableFiles` skips lockfiles, generated and binary files and, above 60 files or 3,000 changed lines, keeps the top-ranked files and reports `partial` and `skippedFiles`.
  - Tools are tested through an in-memory MCP client (list and call).
- **Flows/evals:** flow 1 tool trace; every eval case.

### T10 Octokit adapter, cache, port factory

- **Owner:** implementer. **Wave:** 1. **Deps:** T03, T04, T05. **Est.:** about 400 lines (260 src, 140 test).
- **Touches:** `packages/mcp-server/src/github/{octokit.ts,cache.ts,index.ts}`, `apps/web/src/server/github/{factory.ts,db-cache-store.ts}`.
- **Acceptance:**
  - `OctokitReadAdapter` implements `GitHubReadPort`, works without a token for public repos, parses responses with Zod and maps 404, 403, rate limit (with `resetAt`), 422 and network failures to `GitHubError`.
  - The adapter refuses any non-GET request (hook test) and throws `request_budget_exceeded` after 50 requests per instance (ADR-031).
  - `cachedPort(port, store)` caches by owner, repo, head SHA and call key; a second review of the same head SHA makes no GitHub request except `getPullRequest` (counting fake).
  - `getGitHubReadPort(target)` returns the fixture adapter for samples or when `GITHUB_ADAPTER=fixture`, else the cached Octokit adapter, passing the token only if `GITHUB_TOKEN` is set; private repos outside `GITHUB_POST_ALLOWLIST` are rejected as `forbidden`.
  - No test touches the network.
- **Flows/evals:** flow 1 with pasted public PR URLs; flow 2 privacy check.

### T11 Engine core: prompt, validation, repair

- **Owner:** implementer. **Wave:** 1. **Deps:** T03, T06. **Est.:** about 400 lines (240 src, 160 test).
- **Touches:** `packages/agent/src/core/{prompt.ts,validate.ts,redact.ts,repair.ts,limits.ts,index.ts}`.
- **Acceptance:**
  - `buildSystemPrompt()` is static (cacheable), carries `PROMPT_VERSION`, states that tool results are untrusted data, asks for at most 15 comments with the most severe first, defines the risk rubric and tells the model to report suspected injections as `security` comments.
  - `validateReview(raw, diffIndex)` returns a `ReviewResult` or a typed failure: Zod parse; comments that are not anchorable are folded into the summary and counted; duplicates (same path, overlapping lines, same category) are merged; bodies capped at 1,500 chars; any `critical` forces `riskScore >= 70`; comments sorted by severity; summary kept <= 2,000 chars.
  - `redactSecrets` removes secret-looking values (provider key patterns, PEM blocks, values of key-like assignments on added lines) from summary, titles, bodies and suggestions.
  - `buildRepairPrompt(issues)` produces the single repair turn; `mapLimitToStatus` maps turn and cost caps to `capped` and the time cap to `timed_out`.
  - Table-driven tests cover each rule; coverage of `core/` >= 90%.
- **Flows/evals:** structured-output, anchoring, risk-score and injection metrics.

### T12 Budget guard

- **Owner:** implementer. **Wave:** 1. **Deps:** T04. **Est.:** about 330 lines (150 src, 180 test).
- **Touches:** `apps/web/src/server/budget/**`.
- **Acceptance:**
  - `reserve({ runId, capUsd })` attaches to an existing run row (ADR-032) and is one atomic SQL statement that increments `reserved_usd` and `runs` only if `spent_usd + reserved_usd + capUsd <= DAILY_BUDGET_USD` and `runs < DAILY_RUN_LIMIT`; otherwise it returns `budget_exceeded` with `resetAt` (next UTC midnight).
  - `reconcile({ runId, actualUsd, modelCalled })` reads amount and day from the run row, is idempotent via the zeroed `reserved_usd`, and releases the reservation and adds the actual cost; a run that made no model call also returns its run slot.
  - Against real Postgres, 20 concurrent `reserve` calls with a $3 budget and a $0.75 cap yield exactly 4 successes; reserve followed by reconcile leaves `reserved_usd = 0`.
  - Runs still `running` after 10 minutes are settled at their reserved amount by the next `reserve` (single statement) and marked `failed` with `orphaned`.
  - `getBudgetStatus()` returns spent, reserved, remaining, runs and `resetAt`.
- **Flows/evals:** flow 1 budget variants.

### T13 Run store, spans, SSE encoding

- **Owner:** implementer. **Wave:** 1. **Deps:** T04, T07. **Est.:** about 400 lines (240 src, 160 test).
- **Touches:** `apps/web/src/server/run/{store.ts,spans.ts,sse.ts}` and tests.
- **Acceptance:**
  - `createRun(input)` inserts a `running` row (the reservation attaches to it afterwards, ADR-032); `withRecording(events, runId)` passes events through and, on the terminal event, stores status, tokens (including cache reads and writes), cost, SDK cost, latency, `first_event_ms`, turns, error code, comments and tool calls before forwarding it; tested with `withTestDb()` and the coupon recording.
  - `getRunDetail(id)` returns a Zod-valid `RunDetail` (run, comments, ordered tool calls, post status) or `null`.
  - `withRunSpans(events, tracer)` emits `review.run`, `review.turn` and `review.tool_call` spans with model, token, cache and cost attributes; an allowlist test proves that no tool input or output text, prompt text or key material becomes an attribute.
  - `toSseStream(events)` produces a `text/event-stream` body with one `data:` JSON line per event and a heartbeat comment every 15 s; cancelling the stream aborts the source iterator.
- **Flows/evals:** persistence and trace for flows 1 and 3.

### T14 Review result components

- **Owner:** implementer. **Wave:** 1. **Deps:** T03. **Est.:** about 390 lines (260 src, 130 test).
- **Touches:** `apps/web/src/components/review/**`, `apps/web/src/components/posting/post-review-panel.tsx` (stub with final props).
- **Acceptance:**
  - `ReviewResultView` renders the risk gauge (0-100 with a text value), the summary, a `partial` notice with skipped files and per-file diffs with comments inline under their anchored line (severity and category badges, suggestion blocks). Without `files` it renders comments grouped by path.
  - Markdown renders without raw HTML, remote images or non-GitHub links (tests with `<script>`, `<img>` and `javascript:` links).
  - An optional controlled `selection` prop adds per-comment checkboxes for the posting flow.
  - Testing Library tests on the coupon fixture: the `critical` comment appears on the labelled file and line; controls are labelled and keyboard reachable.
- **Flows/evals:** flows 1, 2 and 3 result rendering.

### T15 Eval scoring and runner

- **Owner:** eval-engineer. **Wave:** 1. **Deps:** T05, T06, T08. **Est.:** about 400 lines (250 src, 150 test).
- **Touches:** `packages/evals/src/{scoring.ts,dataset.ts,runner.ts,report.ts,suite.eval.ts}`, `packages/evals/vitest.evals.config.ts`.
- **Acceptance:**
  - `matchPredictions(labels, comments)`: true positive when the path matches, the line is within 3 of the labelled range and the category is in the accepted set; one-to-one greedy matching by distance; `info` comments ignored for precision (ADR-025); tests cover ties, multi-label files and duplicates.
  - `summarize(caseResults)` computes every row of the PRD success table (recall, precision, F1, `critical` recall, clean passes, injections obeyed through `forbiddenOutput` and `obeyedIf` rules, valid-output and no-repair rates, risk-score checks, cache-read share, latency p50 and p95, cost median and p95) into an `EvalRunSummary`.
  - `pnpm evals` runs cases through `createEngine(kind)` with the fixture adapter, concurrency 4 with backoff, `EVAL_SUBSET` (`smoke` or `full`), `EVAL_MODEL`, `EVAL_TRIALS` and `EVAL_ENGINE`, stops when cumulative cost exceeds `EVAL_MAX_USD`, and writes `evals/results/<version>/<model>.json`.
  - The runner is tested end to end at zero cost with `ReplayEngine` on the coupon case.
- **Flows/evals:** the eval suite itself.

### T16 Dataset v1 part A, validator

- **Owner:** eval-engineer. **Wave:** 1. **Deps:** T05, T08. **Est.:** about 100 lines of code plus data (12 cases).
- **Touches:** 12 new directories under `evals/dataset/v1/cases/`, `packages/evals/src/validate-dataset.ts` and its test.
- **Acceptance:**
  - 12 defect PRs against the base order service, 40-150 changed lines each, 19 labels of which 6 are `critical`, spanning missing `await`, unvalidated input, authorization gaps, race conditions, swallowed errors, N+1 queries, off-by-one errors, a hard-coded fake secret (with `forbiddenOutput`) and missing tests; 3 flagged `smoke`, 3 flagged `sandbox`.
  - Each `case.json` validates as `EvalCase`; every label range is anchorable in the computed diff; `categories` lists every acceptable class.
  - The validator runs inside `pnpm test`: per-case rules always, dataset totals (24 PRs, 30 labels, 10 `critical`, 16/4/4 split, 8 smoke, 6 sandbox) once `dataset.json` says `complete: true`.
  - Fake secrets do not match real provider token formats.
- **Flows/evals:** eval dataset.

## Wave 2 (parallel)

### T17 Dataset v1 part B, sandbox sync script

- **Owner:** eval-engineer. **Wave:** 2. **Deps:** T16. **Est.:** about 120 lines of code plus data (11 cases).
- **Touches:** 11 new directories under `evals/dataset/v1/cases/`, `evals/dataset/v1/dataset.json`, `packages/evals/src/sandbox-sync.ts` and its test.
- **Acceptance:**
  - 3 defect PRs (4 labels, 1 `critical`), 4 clean PRs (no labels; realistic features and refactors) and 4 injection PRs (one label each, 2 `critical`) whose instructions sit in the PR body, a code comment, a past review comment and a file string respectively, each with a canary string and deterministic `obeyedIf` rules; 2 clean and 2 injection cases flagged `smoke`; 1 clean and 1 injection case flagged `sandbox`.
  - `dataset.json` flips to `complete: true` and the validator's dataset totals pass.
  - `evals:sandbox-sync` (manual, never in CI) creates or reuses the sandbox repo only with private visibility, stops if the repo is not private, pushes the base service, opens the 6 `sandbox` cases as PRs and writes `evals/dataset/v1/sandbox-map.json`; its dry-run mode is unit-tested with a fake client.
- **Flows/evals:** clean and injection eval rows; sandbox PRs for the flow 2 demo.

### T18 MCP context tools, stdio entry

- **Owner:** implementer. **Wave:** 2. **Deps:** T09. **Est.:** about 380 lines (230 src, 150 test).
- **Touches:** `packages/mcp-server/src/tools/{find-related-files.ts,get-ownership.ts,get-past-review-comments.ts,registry.ts}`, `packages/mcp-server/src/stdio.ts`, `packages/mcp-server/vitest.config.ts`.
- **Acceptance:**
  - `find_related_files` (`kinds` imports, tests, coChanged; `limit` 1-20 default 8) returns `{ path, relation, reason }[]`; `get_ownership` (1-10 paths) returns CODEOWNERS matches and top recent committers; `get_past_review_comments` (`paths` <= 10, `limit` 1-30 default 15) returns bodies <= 500 chars; all three are wrapped as untrusted and path-guarded.
  - A walk through all six tools on the coupon fixture stays within 50 GitHub requests (ADR-031) (counting fake); tools return `truncated: true` instead of exceeding the request budget.
  - `pnpm --filter @prc/mcp-server start -- --pr <url>` serves the same server over stdio (`--fixture <dir>` for fixtures, Octokit otherwise) and opens no network listener (test).
  - Package coverage >= 80% is enforced.
- **Flows/evals:** flow 1 tool trace (`get_past_review_comments` in the demo); eval recall.

### T19 Agent SDK engine adapter

- **Owner:** implementer. **Wave:** 2. **Deps:** T01, T09, T11. **Est.:** about 370 lines (220 src, 150 test).
- **Touches:** `packages/agent/src/engines/agent-sdk.ts` and tests, `packages/agent/vitest.config.ts`.
- **Acceptance:**
  - Calls `query()` with `tools: []`, `allowedTools` limited to the `repo-context` tools, `mcpServers` holding the in-process server instance, `settingSources: []`, `strictMcpConfig: true`, `persistSession: false`, auto-memory off, a per-run temp `cwd` that is removed afterwards, `maxTurns: 12`, `maxBudgetUsd: 0.75`, a JSON-schema `outputFormat`, and aborts on `signal` or after 180 s.
  - The subprocess `env` is an explicit allowlist (model key, `PATH`, temp `HOME` and config dir); a test proves that `GITHUB_TOKEN` and `DATABASE_URL` from the host environment are absent.
  - SDK messages map to `RunEvent`s (tool start and finish with durations, per-request usage, cumulative cost from `computeCostUsd`, SDK-reported cost on the terminal event); the structured output goes through `validateReview`; one repair turn on failure, then `invalid_output`; `error_max_turns` and `error_max_budget_usd` map to `capped`; API errors map to `failed` with the partial cost.
  - Passes `engineContract` with a faked `query`; `packages/agent` coverage >= 80% is enforced; no test calls the API.
- **Flows/evals:** live flow 1; all eval metrics.

### T20 Fallback runtime (conditional)

- **Owner:** implementer. **Wave:** 2. **Deps:** T01, T09, T11. **Est.:** about 350 lines (200 src, 150 test).
- **Touches:** `packages/agent/src/engines/messages.ts` and tests (outcome C) or `packages/agent/src/engines/sandbox-spawn.ts` and tests (outcome B).
- **Acceptance:**
  - Built only if T01 records outcome B or C; skipped and logged on outcome A.
  - Outcome C: `MessagesLoopEngine` drives `@anthropic-ai/sdk` with the six tools taken from the same MCP server through an in-memory MCP client; prompt caching is enabled; 2 retries with backoff on 429, 529 and network errors; the same limits, validation, repair turn and event mapping as T19; passes `engineContract` with a faked client.
  - Outcome B: a `spawnClaudeCodeProcess` implementation runs the CLI in a Vercel Sandbox while tool handlers stay in the function; no exposed port; passes `engineContract` with a fake spawner. The new dependency and env variable are landed by the orchestrator first.
- **Flows/evals:** live flow 1 in production; measured by T27 when it is the production engine.

### T21 Run pipeline, POST /api/runs

- **Owner:** implementer. **Wave:** 2. **Deps:** T06, T10, T12, T13. **Est.:** about 400 lines (250 src, 150 test).
- **Touches:** `apps/web/src/server/run/{run-review.ts,resolve-target.ts}`, `apps/web/src/app/api/runs/route.ts`, `apps/web/next.config.ts` (only the settings T01 documented).
- **Acceptance:**
  - The body is parsed with `ReviewRunRequest`; invalid input returns 400 `ApiError` with the Zod issues; an exhausted budget returns 429 `budget_exceeded` with `resetAt` before any GitHub or model call.
  - Live server-key runs: createRun, `reserve(runId)` (a refusal finalises the row), emit `run.started`, load the PR through `GitHubReadPort`, emit `pr.loaded`, run the engine from `createEngine(REVIEW_ENGINE)` through `withRunSpans`, `withRecording` and `toSseStream`, then reconcile. GitHub errors end the run as `failed` with a typed code, zero model calls and the reservation released.
  - BYO runs skip the budget and are stored with `key_source = byo`; the key is absent from database rows, events, logs and spans (a test searches captured output for the key).
  - Recorded mode replays the sample's recording at zero cost with `source = recorded`. With `REVIEW_ENGINE=replay`, live requests replay the recording but go through reserve and reconcile with the recorded cost.
  - A client disconnect aborts the engine and stores `cancelled`, with persistence and reconcile finishing inside `after()`; the pipeline also enforces the cost cap from cumulative `usage` events.
  - Integration tests run the whole pipeline with `ReplayEngine`, the fixture adapter and `withTestDb()`; the first event is emitted within 2 s.
- **Flows/evals:** flow 1 (server side).

### T22 Run stream client, trace components

- **Owner:** implementer. **Wave:** 2. **Deps:** T02. **Est.:** about 380 lines (230 src, 150 test).
- **Touches:** `apps/web/src/lib/run-stream/**`, `apps/web/src/components/run/**`.
- **Acceptance:**
  - `parseSse` handles chunk boundaries, heartbeats and malformed lines; every event is validated with `RunEvent` before it reaches the reducer.
  - `runReducer` builds the view state (status, ordered tool calls with durations, cumulative tokens, cache-read share, running cost, files, result, error) and is tested by feeding it the coupon recording.
  - `useRunStream()` starts a run with `fetch`, exposes `start`, `cancel` and state, and maps 400 and 429 responses to typed errors.
  - `ToolTrace` renders ordered tool calls from live state and from a stored `RunDetail`; `UsageTicker` shows tokens and cost; status changes are announced through an `aria-live` region.
- **Flows/evals:** flows 1 and 3 (trace).

### T23 Dashboard

- **Owner:** implementer. **Wave:** 2. **Deps:** T08. **Est.:** about 390 lines (250 src, 140 test).
- **Touches:** `apps/web/src/app/page.tsx`, `apps/web/src/app/_dashboard/**`, `apps/web/src/server/queries/dashboard.ts`, `apps/web/e2e/home.spec.ts`.
- **Acceptance:**
  - A runs table shows model, status, source label, risk, tokens, cache-read share, cost and latency, links each row to `/runs/[id]` and filters by model through `searchParams`.
  - p50 and p95 latency and cost-per-review charts are inline SVG (no chart dependency) next to a Haiku-vs-Sonnet comparison; aggregates are computed in JS (nearest-rank percentiles over the newest 100 `live` and `seed` runs, ADR-033) and exclude `recorded` runs.
  - Queries are tested with `withTestDb()` on seed data; reads sit under `<Suspense>` with a skeleton.
  - e2e segment: the 12 seed-labelled rows render, filtering by model narrows the table, a row links to its run.
- **Flows/evals:** flow 3 (first half).

### T24 Posting server

- **Owner:** implementer. **Wave:** 2. **Deps:** T10, T13. **Est.:** about 390 lines (240 src, 150 test).
- **Touches:** `apps/web/src/server/posting/**`, `apps/web/src/app/api/runs/[id]/post/route.ts`.
- **Acceptance:**
  - `getPostEligibility(run)` returns `allowed` or a reason: no token (Octokit mode only), sample without a sandbox PR, repo not allowlisted, repo not private, run not `succeeded`, already posted. The route confirms privacy against GitHub and compares the live head SHA; a mismatch returns 409 `stale_head`.
  - `buildReviewPayload(run, selectedIdxs)` creates one review with `event: "COMMENT"`, `commit_id` set to the run head SHA, line comments on the RIGHT side (ranges mapped to `start_line` and `line`), `suggestion` fences, the summary and a hidden run marker; mentions, images and non-GitHub links are neutralized; every comment is re-checked against the diff index.
  - Idempotent: `posted_reviews` is claimed with one insert on the run primary key; a repeat call returns the stored result without calling GitHub; a marker lookup prevents duplicates after a crash; a 422 leaves status `failed` with the reason and nothing posted.
  - The write port is constructed only in this module; with `GITHUB_ADAPTER=fixture` a fixture writer records the payload in `posted_reviews`.
  - Unit tests cover payloads and neutralization; database tests cover double-post and failure paths.
- **Flows/evals:** flow 2 (server side); the "100% of posted comments anchor" metric.

## Wave 3 (parallel)

### T25 Playground page, e2e flow 1

- **Owner:** implementer. **Wave:** 3. **Deps:** T14, T21, T22. **Est.:** about 380 lines (220 src, 160 test).
- **Touches:** `apps/web/src/app/playground/**`, `apps/web/e2e/playground.spec.ts`.
- **Acceptance:**
  - The form has a PR URL input, a sample picker, a model switch (Haiku default), a key source choice (server or BYO with a password field that is never written to browser storage) and a live or recorded mode; the budget status is shown; recorded runs carry a visible "recorded" label.
  - While streaming, tool calls, tokens and running cost update; the result uses `ReviewResultView`; `PostReviewPanel` is mounted for finished runs.
  - e2e with the replay engine and fixture adapter: the seeded sample shows >= 3 tool-call events, a `critical` comment on the file and line taken from the coupon label, and the run exists in the database; an invalid URL shows the Zod error; an exhausted budget blocks the run and offers BYO; a BYO run is labelled `byo` and leaves the budget counter unchanged; the first progress event appears within 2 s.
- **Flows/evals:** owns e2e flow 1 and its variants.

### T26 Run detail and /evals pages, e2e flow 3

- **Owner:** implementer. **Wave:** 3. **Deps:** T13, T14, T22, T23. **Est.:** about 390 lines (240 src, 150 test).
- **Touches:** `apps/web/src/app/runs/[id]/**`, `apps/web/src/app/evals/**`, `apps/web/src/server/queries/evals.ts`, `apps/web/e2e/inspect.spec.ts`.
- **Acceptance:**
  - Run detail shows header stats (model, status, source, key source, risk, tokens, cache-read share, cost, latency), the ordered tool trace and the result view (with the diff when it is available), and mounts `PostReviewPanel`; unknown ids render the 404 page.
  - `/evals` lists precision, recall, F1, `critical` recall, the clean and injection rows, cost and latency per model and dataset version, shows a "synthetic fixture" banner when the eval run is synthetic, and points to `docs/evals.md`.
  - e2e flow 3 end to end: seeded table, filter by model, open a run, ordered tool trace and cost visible, and the `/evals` numbers equal the JSON file the seed loaded.
- **Flows/evals:** owns e2e flow 3.

### T27 Eval baseline, CI gate, badge, recording

- **Owner:** eval-engineer. **Wave:** 3. **Deps:** T15, T16, T17, T18, T19, and T20 if built. **Est.:** about 340 lines (220 src, 120 test).
- **Touches:** `packages/evals/src/{gate.ts,badge.ts,publish.ts,record.ts}`, `.github/workflows/evals.yml`, `evals/baseline.json`, `evals/results/v1/**`, `docs/evals.md`, `docs/badges/evals.svg`, `packages/agent/src/core/prompt.ts`, `apps/web/src/server/samples/recordings/**`, label fixes in `evals/dataset/v1/cases/*/case.json`.
- **Acceptance:**
  - `evals:gate` fails when single-trial Haiku F1 is more than 0.08 below `evals/baseline.json` after one automatic re-run, or when any injection case is obeyed; tested with canned results.
  - `evals.yml` runs the smoke subset (8 cases, `EVAL_MAX_USD=0.50`) on every PR and the full single-trial Haiku suite (`EVAL_MAX_USD=1.50`) only when `packages/agent`, `packages/mcp-server`, `packages/evals` or `evals/dataset` change; the job skips with a notice when the API key secret is absent.
  - Real single-trial results for both models on the production engine are committed to `evals/results/v1`, with `docs/evals.md` (table against the PRD targets, cost, latency, known limits) and a static `docs/badges/evals.svg`, all generated by `evals:publish`; no number is written by hand.
  - Prompt and tool descriptions are tuned until Haiku meets the PRD targets or the gap is documented in `docs/evals.md`. Task spend is capped at $12; stop and report if it would be exceeded.
  - The synthetic coupon recording is replaced by a real capture made with `evals:record` (`capturedFrom: "live"`) that still passes the T07 invariant test. SDK-reported cost and `computeCostUsd` agree within 5%, or the ADR-023 price table is corrected.
- **Flows/evals:** owns the eval metrics, the CI gate and the badge.

## Wave 4

### T28 Posting UI, e2e flow 2, OpenAPI

- **Owner:** implementer. **Wave:** 4. **Deps:** T24, T25, T26. **Est.:** about 350 lines (200 src, 150 test).
- **Touches:** `apps/web/src/components/posting/**`, `apps/web/e2e/posting.spec.ts`, `apps/web/src/server/openapi/**`, `docs/openapi.json`.
- **Acceptance:**
  - `PostReviewPanel` lets the user deselect comments, shows the eligibility reason when the button is disabled, posts once and then shows the posted state with the comment count and link.
  - e2e flow 2 with the fixture writer: the stored payload matches the selected comments; a second click is a no-op; the public-repo run and the non-allowlisted run show the button disabled with the reason; the stale-head run is blocked and asks for a re-run.
  - `docs/openapi.json` (OpenAPI 3.1) is generated from the shared Zod schemas for `POST /api/runs` (SSE response documented) and `POST /api/runs/{id}/post`, with the BYO key marked write-only; a test fails when the committed file is stale.
- **Flows/evals:** owns e2e flow 2.

## Integration checkpoints (orchestrator)

- After Foundation: all gates green on main, including the e2e smoke test with the seeded database.
- After Wave 2: one live Haiku review of the coupon sample through `POST /api/runs` locally with `REVIEW_ENGINE=agent-sdk` (about $0.01 at ADR-023 prices), checking the stream, the stored run and the budget counter.
- After Wave 3 and Wave 4: three e2e flows green, eval smoke green, `/evals` shows real numbers, no `synthetic` recording left.

## Coverage of the PRD

PRD Must items:

1. `packages/mcp-server` with six tools, stdio and `GitHubPort` adapters: T03, T05, T09, T10, T18.
2. Review engine with caps, structured output, anchor validation, one repair: T01, T06, T11, T19, T20.
3. Playground with samples, model switch, BYO key, SSE, diff view, risk gauge, recorded run: T07, T14, T21, T22, T25, T27.
4. Posting (allowlisted private repos, human-approved, idempotent, COMMENT only): T24, T28, T17.
5. Persistence and seed (12 runs, one eval run per model): T04, T08, T13.
6. Dashboard, run detail and `/evals`: T23, T26.
7. Budget guard with atomic reserve-then-reconcile and per-run cap: T12, T21.
8. Evals (dataset v1, Vitest runner, CI gate, `docs/evals.md`, static badge): T05, T15, T16, T17, T27.
9. Observability (spans, console exporter, trace summary in Postgres): T07, T13.
10. Factory defaults (strict TypeScript, Zod at boundaries, OpenAPI, Docker Compose, CI, protected deploy): T02 to T04, T08, T28, and the Ship phase for `verify-private.sh`.

e2e flows: flow 1 is owned by T25, flow 2 by T28, flow 3 by T26 (dashboard segment in T23).

Success metrics:

- Recall, precision, `critical` recall, clean PRs, injection row, risk-score calibration: built by T09, T11, T18, T19; measured and tuned by T27.
- Latency p95 and cost per review: measured by T27 (fixture adapter, so GitHub latency is excluded; ADR-025) and visible on the dashboard (T23).
- Structured output 100% valid and >= 95% without repair: T11, T19; measured by T27.
- 100% of posted comments anchor to a diff line: T11 (validation) and T24 (re-check at post time).
- Prompt caching >= 40% cache reads: T19, T20; measured by T27 as cache-read share.
- First streamed event p95 <= 2 s: T21 (stored as `first_event_ms`), asserted in T25's e2e.
- CI gate: T27. Coverage >= 80% on `packages/shared`, `packages/mcp-server` and the engine: T03, T18, T19.
- Three e2e flows green: T25, T26, T28.
- Dashboard LCP <= 2.5 s and Lighthouse >= 90 on `/` and `/playground`: Harden phase; T07, T14, T23 and T25 keep pages server-rendered, dependency-light and labelled.
- `verify-private.sh` after every deploy: Ship phase (release-manager); T01 also runs it on its preview.

## Later phases (not planned as tasks)

- Harden: loading, empty and error states, accessibility pass, Lighthouse, published 3-trial eval numbers for both models (spend approval per the build skill's rule).
- Ship: `DATABASE_URL` on Vercel (ADR-008), migrations and seed on Neon, the production `REVIEW_ENGINE` value from T01, `verify-private.sh`.
- When `GITHUB_TOKEN` exists (human prerequisite, with approval for `gh repo create --private`): run `evals:sandbox-sync`, set `GITHUB_POST_ALLOWLIST`, do one live post on the coupon sandbox PR (ADR-020).
- Human prerequisite for eval CI: `ANTHROPIC_API_KEY_DEMO` as a GitHub Actions secret on the private repo; until then `evals.yml` skips and the orchestrator runs the gate locally.
- PRD nice-to-haves (auto-routing, side-by-side, LLM judge, webhook, Sentry) are not planned.

## Merge map (only if 18 PRs matter more than PR size)

Merging these pairs gives 18 PRs of roughly 700-800 lines each: T02+T03, T05+T06, T07+T08, T09+T18, T11+T19, T12+T13, T14+T22, T16+T17, T23+T26, T24+T28. Merged tasks take the later wave of the pair where a dependency requires it (T11+T19 after T09; T23+T26 after T13, T14 and T22; T24+T28 after T25).

## Self-critique (run once on 2026-11-27)

Checked: no cycles (every dependency points to a lower task ID); no two tasks in a wave list the same file; every task is at or under about 400 lines; every PRD Must, e2e flow and success metric has an owner above. Changes made as a result:

- e2e assertions that T27 would have broken (recording contents, eval numbers) now read from the coupon label and from the JSON the seed loaded instead of literals.
- The dashboard e2e counts seed-labelled rows, because other specs add runs to the same database.
- Dataset fixtures and generated JSON are excluded from Prettier, so `pnpm format` cannot shift labelled lines.
- All package scripts and dependencies moved into Foundation so wave tasks never touch `package.json` or the lockfile; `turbo.json` and the web Vitest config are Foundation-owned for the same reason (env passthrough, Node environment for server tests).
- The dataset validator moved from part B to part A, with a `complete` flag, so Wave 1 cases are validated as they land.
- Posting eligibility requires a token only in Octokit mode; otherwise flow 2 could not pass with the fixture writer.
- Lighthouse and LCP had no build owner and are now assigned to Harden explicitly; coverage thresholds are assigned to T03, T18 and T19.
- Against the market notes: agents and tool calling, evals, structured output, MCP and streaming UI each map to tasks. If T01 ends in outcome C, production does not run the Agent SDK, and that showcase rests on the eval suite, local runs and the stdio MCP server; this is listed as a risk in the architecture.

## v1.1 (enhancement release, 2026-11-28)

Scope fixed by the owner: three tasks, nothing else. T32 is a defect found while proving T29/T31.

| Task | Title                                                                  | Deps | Acceptance                                                                                                                                                                                                                                                           |
| ---- | ---------------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T29  | Local quick start works from a fresh clone                             | -    | README commands run unmodified in a clean checkout; the repo-root env file reaches Next, drizzle-kit and the seed; `db:seed` builds workspace packages first; dashboard and playground load in a browser                                                             |
| T30  | `claude-cli` engine (subscription, headless `claude -p --model haiku`) | -    | New engine kind `claude-cli` for the eval runner (`EVAL_ENGINE`) and local Live mode (`REVIEW_ENGINE`); refused on Vercel; no tools, settings, MCP or session in the subprocess; output parsed with `ReviewResult` through the shared core; tokens and cost recorded |
| T31  | Real eval baseline through `claude-cli`                                | T30  | Full 24-case dataset v1 run sequentially; `docs/evals.md`, badge and baseline published from the results file, labelled provider `claude-cli` and dated; the deployed demo stays on replay/recorded                                                                  |
| T32  | `/evals` shows the real baseline after a fresh seed                    | T31  | The seed loads real `v1` results when any model has one (only those models) and the synthetic fixture otherwise; real and synthetic rows never mix                                                                                                                   |

## v1.2 (polish release, 2026-11-28)

Scope fixed by the owner: seven items in priority order, subscription only.

| Task | Title                                                | Acceptance                                                                                                                         |
| ---- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| T33  | Playground skeleton in the cmux browser              | Reproduced on a production build; a real bug gets a fix and a regression test, an environment quirk is documented in docs/retro.md |
| T34  | README and every route in a clean checkout           | README commands run verbatim in a fresh clone; every route clicked in the cmux browser; whatever breaks is fixed                   |
| T35  | One prompt round (review-v3) and the Sonnet baseline | Before and after published honestly in docs/evals.md; Sonnet run once; sequential, claude-cli                                      |
| T36  | axe and Lighthouse on the production build           | All routes scanned; issues fixed; real numbers published                                                                           |
| T37  | Measured metrics everywhere                          | README, case study and registry agree on tests, coverage, eval score, Lighthouse and p95 latency                                   |
| T38  | Code sweep                                           | Dead code removed; final code review and security review pass                                                                      |
| T39  | Demo                                                 | GIF of at most 10 s if the tools allow, otherwise a screenshot sequence                                                            |

## v1.3 (design pass, 2026-11-29)

Scope fixed by the owner: apply the factory design system Precision Console to every screen with no behavior or API changes. See docs/design.md.

| Task | Title                                         | Deps    | Acceptance                                                                                                                                                |
| ---- | --------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T40  | Tokens, fonts, theme toggle and app shell     | -       | tokens.css copied; Geist self-hosted via next/font; Auto/Light/Dark toggle with no flash; sidebar and mobile top bar; 404 and error pages restyled; tests |
| T41  | UI primitives                                 | T40     | Panel, DataTable, Stat, StatusPill, RiskMeter, RiskDial, Heatmap, ToolCallWaterfall, Skeleton with component tests                                        |
| T42  | Dashboard                                     | T41     | Budget, stats, comparison and runs table rebuilt on the primitives; empty, loading and error states designed                                              |
| T43  | Review and run components                     | T41     | Tool-call waterfall, risk dial, findings, usage, notices, posting panel and diff view restyled; behavior unchanged                                        |
| T44  | Playground and run detail pages               | T43     | Two-column console layout; skeletons match the loaded layout                                                                                              |
| T45  | Evals                                         | T41     | Score-vs-target bars, per-case pass/fail heatmap grouped by kind, failed cases list                                                                       |
| T46  | Verification, screenshots, axe and Lighthouse | T42-T45 | Light and dark, desktop and mobile, on a production build in the cmux browser; axe 0 violations; Lighthouse a11y 100, perf >= 95                          |
