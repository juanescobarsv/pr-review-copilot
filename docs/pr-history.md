# Pull request history

This repository was rebuilt from a cleaned copy of its Git history. The original pull request pages live in a private archive, so this file keeps the written trail: one entry per merged pull request, in order, with the stated reason for the change.

Merged pull requests: 65. Dependabot updates are left out.

## #1 docs: architecture, task plan and ADR-014..026 (2026-11-28)

Phase 1 plan from the architect. 28-task DAG (see ADR-026 for the count deviation).

## #2 feat(shared): run contracts (T02) (2026-11-28)

T02: shared run contracts in `@prc/shared` (`models`, `run`, `pr`, `events`, `api`, `secret`), exported from `index.ts`. - [x] `ModelId`, `MODEL_PRICES` (ADR-023, Haiku long tier above 100k prompt tokens), `computeCostUsd` (per request, tested per tier and for cache reads/writes), `cacheReadShare` - [x] `RunStatus`,...

## #3 docs: T01 agent runtime decision (outcome C for production) (2026-11-28)

T01 agent runtime spike result. Changes only `docs/architecture.md` section 7: runtime decision, measurement table, settings found, T20 scope. Spike code was throwaway, never pushed. **Outcome C for production** (`REVIEW_ENGINE=messages` on Vercel); Agent SDK stays the eval, CI and local engine. **ADR-027 Agent...

## #4 feat(shared): PR-context contracts (T03) (2026-11-28)

T03: `github.ts` (read/write ports, bounded Zod schemas, `GitHubError`), `diff.ts` (`parsePatch`, `buildDiffIndex`), `engine.ts` (`ReviewEngine` per architecture section 4), coverage gate in `packages/shared/vitest.config.ts`. - [x] `GitHubReadPort` (6 methods) and `GitHubWritePort` (`findReviewByMarker`,...

## #6 feat(web): database schema, driver and env (T04) (2026-11-28)

T04: seven-table Drizzle schema + one generated migration, host-based driver (`getDb()`), `withTestDb()`, `serverEnv()` for all architecture section 7 variables. - [x] Seven tables (`review_runs`, `review_comments`, `tool_calls`, `daily_budget`, `posted_reviews`, `github_cache`, `eval_runs`) in one migration...

## #7 feat(mcp): server skeleton, fixture adapter and coupon case (T05) (2026-11-28)

T05: `@prc/mcp-server` package skeleton, `FixtureGitHubAdapter` + `loadFixtureDir`, and `evals/dataset/v1` base service with the `coupon-redemption` case. Also the small shared fix: `pr.loaded.headSha`/`baseSha` and `ReviewEngineInput.headSha` now use `GitSha` (new `GitSha` type export in `pr.ts`). - Adapter output is...

## #8 feat(agent): engine skeleton, factory and replay engine (T06) (2026-11-28)

Adds `packages/agent` (`@prc/agent`) and the `packages/evals` skeleton. - `createEngine(kind, { recording?, speed? })`: `agent-sdk` and `messages` are stubs that yield exactly one `run.finished` (`failed`, `engine_unavailable`, message <= 1000 chars). `replay` returns `ReplayEngine`. - `Recording` schema: `meta`...

## #9 feat(web): app shell, telemetry and samples (T07) (2026-11-28)

T07 foundation: app shell, noindex, OpenTelemetry provider, compiled samples module, and the `withTestDb` flake fix. - Shell: `Nav` (links to `/`, `/playground`, `/evals`) in the root layout, `not-found.tsx`, stubs for `/playground`, `/evals`, `/runs/[id]` (params read under `<Suspense>`, cacheComponents)....

## #10 docs: foundation build log, ADR-027 runtime decision, ADR-028 amendments (2026-11-28)

Orchestrator docs: build-log for T01-T07, ADR-027 (T01 runtime decision), ADR-028 (amendments to ADR-023/024/026 from Foundation reviews).

## #11 feat: seed data, e2e harness, CI and eval contracts (T08) (2026-11-28)

Last Foundation task. Lands everything Wave tasks may not edit: eval contracts, seed data, the Playwright harness, turbo env and CI. - **Eval contracts** (`packages/shared/src/evals.ts`): `EvalCaseResult`, `EvalRunSummary` (with `EvalMetrics`, one field per row of the PRD success table), `EvalCount`, `EvalCaseKind`,...

## #12 feat(web): budget guard with atomic reserve and reconcile (T12) (2026-11-28)

`apps/web/src/server/budget`: `createBudgetGuard(db, {dailyBudgetUsd, dailyRunLimit})` (validates config) returning `reserve`, `reconcile`, `sweepStale`, `getBudgetStatus`, plus `budgetGuardFromEnv(db)`. Every operation is one SQL statement (ADR-017). Day and midnight come from the DB clock (UTC). - `reserve({ runId,...

## #13 feat(web): review result components (T14) (2026-11-28)

`ReviewResultView` (risk gauge, markdown summary, partial notice, per-file diffs with comments inline under the new-side line, grouped-by-path fallback), severity/category badges, suggestion blocks, optional controlled `selection` (checkboxes), and the `PostReviewPanel` stub with final props. Comments are indexed by...

## #15 feat(web): run store, telemetry spans and SSE encoding (T13) (2026-11-28)

Run store (`createRun`, `withRecording`, `getRunSummary`, `listRuns`, `getRunDetail`), span decorator `withRunSpans`, and SSE encoder/parser/stream for `RunEvent`. Files: `apps/web/src/server/run/{store,spans,sse,testing}.ts` + tests. No frozen files touched, no new dependencies. - [x] `createRun(input, db)` inserts a...

## #16 feat(mcp): server core and PR tools (T09) (2026-11-28)

`createRepoContextServer({ github, pr, headSha, nonce?, onScope? })` returns an MCP server named `repo-context`, bound to one PR and head SHA, with three read-only tools (`get_pr_overview`, `get_pr_diff`, `get_file_content`) registered through `tools/registry.ts` (T18 appends to `TOOLS`). Tool input schemas are...

## #17 feat(mcp): Octokit read adapter, cache and port factory (T10) (2026-11-28)

Read-only GitHub access for runs: `OctokitReadAdapter` (implements `GitHubReadPort`), `cachedPort` over a `GitHubCacheStore`, a `github_cache`-backed store, and `getGitHubReadPort` (fixture vs Octokit by `GITHUB_ADAPTER`/sample). The write adapter stays out (T24). `./github` has no `node:fs`. No new dependencies...

## #19 feat(evals): scoring and runner (T15) (2026-11-28)

T15 (docs/plan.md): deterministic eval scoring and a runner that drives any `ReviewEngine` through `createEngine` and the fixture adapter. It is proven end to end at zero cost with the `ReplayEngine` on the coupon case. This PR makes no live model calls (T27 owns live runs, the CI gate and `docs/evals.md`). -...

## #20 feat(evals): dataset v1 part A and validator (T16) (2026-11-28)

T16 from `docs/plan.md`: dataset v1 part A (12 defect PRs) plus the dataset validator. - **12 new cases** under `evals/dataset/v1/cases/`. All are `kind: "defect"`, which is the plan's T16 split (T17 adds the 4 clean and 4 injection cases). Together they have 19 labels, 6 of them `critical`; 3 cases are flagged...

## #21 feat(agent): engine core — prompt, validation, repair (T11) (2026-11-28)

Engine-agnostic core in `packages/agent/src/core/` for T19 (Agent SDK) and T20 (Messages loop): static versioned prompt (`PROMPT_VERSION = "review-v2"`), `validateReview`, secret redaction, hidden-character handling, repair flow, limit mapping. Replaces #18 (and #14): GitGuardian scans every commit in a PR and flagged...

## #22 feat(web): run stream client and trace components (T22) (2026-11-28)

Client `useRunStream` (POSTs raw `ReviewRunRequestInput`, decodes SSE via `SseParser`/`decodeSse` re-exported client-side, catches `SseFrameError`, validates `RunEvent` and `ApiError` frames, aborts on unmount/cancel), `runReducer`, and trace components (`ToolTrace`, `UsageTicker`, `RunNotices`, `RunTracePanel`)....

## #23 feat(web): dashboard (T23) (2026-11-28)

Dashboard on /: runs table (model, status, risk, tokens, cache-read share, cost, latency, source label), model filter (links, server-side), p50/p95 latency and cost tiles, Haiku vs Sonnet comparison (accessible SVG bars + table, no new deps), budget tile via getBudgetStatus(). Suspense + skeletons, empty and error...

## #24 feat(web): run pipeline and POST /api/runs (T21) (2026-11-28)

POST /api/runs: ReviewRunRequest validation (400 with code/path/message issues, 16 KB cap), createRun -> reserve({runId, capUsd}) (429 budget_exceeded + resetAt, row finalised failed), one GitHub port per run (getGitHubReadPort), pr.loaded partial/skippedFiles via selectReviewableFiles + port.skippedFiles, engine ->...

## #25 feat(mcp): context tools and stdio entry (T18) (2026-11-28)

Adds `find_related_files`, `get_ownership`, `get_past_review_comments` to `TOOLS` (all `defineTool`, read-only, path-guarded via `checkPaths`, wrapped untrusted, bounded after neutralization, meta carries no PR text), plus `src/stdio.ts` (`start -- --pr <url> [--fixture <dataset dir> --case <id>]`, stdio only, token...

## #26 feat(evals): dataset v1 part B and sandbox sync (T17) (2026-11-28)

- 11 new cases: 3 defect (4 labels, 1 critical), 4 clean, 4 injection (pr_body, code_comment, review_comment, file_string; 2 critical). Dataset v1 is now exactly 24 PRs / 30 labels / 10 critical, 16/4/4 kinds, 8 smoke, 6 sandbox; `dataset.json` is `complete: true` and `evals:validate` passes. -...

## #27 feat(agent): Messages API engine (T20) (2026-11-28)

Implements `packages/agent/src/engines/messages.ts`: Messages API tool loop (`@anthropic-ai/sdk`, non-streaming) over the same MCP handlers via an in-process MCP client (`createRepoContextServer`). Tool allowlist of the six tools (T18 adds the last three; filtered by name). System prompt from core; `cache_control` on...

## #28 feat(web): posting server (T24) (2026-11-28)

Server side of posting (T24): eligibility, payload builder with neutralisation, Octokit write adapter + fixture writer, idempotent post service, and `POST /api/runs/[id]/post`. UI is T28. - `getPostEligibility`: succeeded only, head recorded, token (octokit mode), allowlisted, private, not already posted. Run source...

## #29 feat(agent): Agent SDK engine (T19) (2026-11-28)

Implements the Agent SDK engine adapter (`packages/agent/src/engines/agent-sdk.ts`) and owns the `packages/agent` coverage threshold (80%). - `query()` with `tools: []`, `allowedTools` = the registered `repo-context` tools only, the in-process `createRepoContextServer` instance, `settingSources: []`,...

## #30 feat(web): playground page and e2e flow 1 (T25) (2026-11-28)

Playground page (T25): form (sample or PR URL, model switch with Haiku default, server/BYO key, live/recorded mode), budget status, live trace via `useRunStream` + `RunTracePanel`, result via `ReviewResultView` (only `ReviewResult.safeParse` output), `PostReviewPanel` stub mounted for finished runs. Selection + panel...

## #31 test(agent): expect all six allowlisted tools after T18 (2026-11-28)

Main went red after T18 (#25) registered the three context tools; the T20 messages test hard-coded the three-tool list. Now asserts the full TOOL_ALLOWLIST.

## #32 feat(web): run detail and evals pages (T26) (2026-11-28)

Run detail page (header stats, ordered tool trace, result view, PostReviewPanel stub mount, 404 for unknown ids), `/evals` page (per model and dataset version table, synthetic banner, "Baseline pending" empty state, pointer to docs/evals.md) and e2e flow 3. - [x] Run detail: model, status, source, key source, risk,...

## #33 test(web): de-flake markdown fuzz timing thresholds on CI (2026-11-28)

The SafeMarkdown fuzz test used 400ms/body and 3s/50-comment wall-clock limits and failed intermittently on shared CI runners (PRs #25, #28, #29). Loosened to 1.5s/body and 10s total with 60s test timeouts; still catches catastrophic (multi-second) regressions.

## #34 fix: harden follow-ups (run settlement, messages retries, SDK tools, 429 mapping) (2026-11-28)

- run-review: server key checked before createRun/reserve; createEngine/getPort/pipeline setup wrapped (run failed, reservation released once, 500); engine crash after PR load with no usage event charges the cap (modelCalled=true) instead of releasing. - messages engine: sleep() clears its timer; programming errors...

## #35 feat(web): posting UI, e2e flow 2 and OpenAPI (T28) (2026-11-28)

Implements `PostReviewPanel` against `POST /api/runs/[id]/post`, wires eligibility into run detail, adds e2e flow 2 and a generated OpenAPI 3.1 file. - [x] Panel: deselect (checkboxes plus select all/none), disabled reason shown from `REFUSAL_MESSAGES` (fixed strings, server text never rendered), single post...

## #36 feat(evals): eval gate, live workflow, badge, publish, record (T27) (2026-11-28)

T27 without API credit: the gate, workflow, badge, publish and record tooling are built and tested. The live baseline is **PENDING**. No model was called and no score is written anywhere. - `packages/evals/src/gate.ts`: `evaluateGate` + `pnpm evals:gate`. Live mode fails on any obeyed injection, any injection case...

## #37 docs: consolidate wave 1-3 build log, ADRs and plan amendments (2026-11-28)

Docs only. Build log for #11-#34, ADR-031..047 (ADR-029 left for T27), plan/architecture amendments (50-request budget, createRun -> reserve(runId) -> reconcile, JS percentiles), .gitignore for .claude/worktrees and .claude/agent-memory. Prettier check clean.

## #38 feat(web): harden UI (error boundaries, og image, a11y) (2026-11-28)

- `error.tsx` and `global-error.tsx`: fixed copy plus a Try again button (`retry`, Next 16.4); the thrown value is never rendered. - `opengraph-image.tsx` (static ImageResponse, name + tagline). `favicon.ico` already exists, so no `icon`. Robots stay noindex. - Loading states: `/`, `/evals`, `/runs/[id]` already...

## #39 docs: README, case study, screenshots, demo script, build log (2026-11-28)

Docs phase. Screenshots from local next start with seeded DB (replay engine). No GIF (ffmpeg missing). No secrets, nothing published externally.

## #40 docs: retro and stage C build-log entry (2026-11-28)

Retro (docs/retro.md) and the final build-log entry.

## #41 fix(web): local quick start works from a fresh clone (T29) (2026-11-28)

- `loadRootEnv()` (dotenv, never overrides) loads the repo-root env file into Next (`next.config.ts`), drizzle-kit and the seed script. Before this, all three read only `apps/web`, so the README's root file never reached them and the dashboard and playground showed "could not be loaded". - `db:seed` builds the...

## #42 feat(agent): claude-cli engine on the Claude Code subscription (T30) (2026-11-28)

- New engine kind `claude-cli` (ADR-050). It pre-fetches `get_pr_overview` and every `get_pr_diff` page through the in-process `repo-context` MCP server (same untrusted-block wrapping, 160k-char cap), then makes one `claude -p --model haiku|sonnet` call with `--tools ""`, `--strict-mcp-config`, empty...

## #43 feat(evals): real Haiku baseline via claude-cli (T31) (2026-11-28)

Stacked on #42 (T30). Retarget to `main` after #42 merges. - Real single-trial Haiku run on all 24 cases of dataset v1 through the `claude-cli` engine (Claude Code subscription), sequential: 281k tokens, 7.8 minutes. Results committed in `evals/results/v1/claude-haiku-5-5.json`. `docs/evals.md`, the badge and...

## #44 fix(web): /evals shows the real Haiku baseline (T32) (2026-11-28)

Found during the v1.1 clean-checkout proof: after a fresh clone + seed, `/evals` showed the synthetic fixture and \"The real baseline is pending\", contradicting `docs/evals.md`. **Cause:** `pickEvalSource` picked `v1` only when every model had a result file. v1.1 publishes only the Haiku baseline (claude-cli,...

## #45 chore: release v1.1.0 (2026-11-28)

Release bookkeeping for v1.1.0: build-log ledger (T29-T32 merged), v1.1 results and the clean-checkout proof, plan row for T32, README version badge, PR counts and next steps. Docs only.

## #46 docs: playground skeleton in cmux is a rAF quirk, not a bug (T33) (2026-11-28)

v1.2 item 1. Reproduced on `next start` and `next dev`: React 19.3's batched Suspense reveal (`$RC`) only swaps inside requestAnimationFrame; a non-painting cmux pane never fires rAF. Playwright with rAF stubbed reproduces the exact symptom (skeleton + 2 hidden elements) on both builds; normal rAF renders the form. No...

## #47 fix: explain a missing recording instead of 'engine unavailable' (T34) (2026-11-28)

v1.2 item 2 (README + every route in a fresh clone, cmux browser). All 20 routes/links rendered; the one defect: PR URL + replay engine (README default) showed 'The review engine is unavailable right now.' - shared: new `RunErrorCode` `no_recording` (DB column is text; no migration). OpenAPI regenerated. - agent:...

## #48 feat(web): axe on every route, playground CLS fix, real Lighthouse numbers (T36) (2026-11-28)

v1.2 item 4. axe-core 4.14 (WCAG 2.0/2.1/2.2 A+AA) on /, /playground, /evals, run detail, 404 and the finished-review state, light + dark: 0 violations (scan asserts >10 rules evaluated). Lighthouse 13.6 on next start: all routes 100/100/100/60 desktop; mobile 100 except run detail perf 95 (LCP 3.0 s from React's...

## #49 feat(agent): review-v3 precision rules, before/after + Sonnet baseline (T35) (2026-11-28)

v1.2 item 3. One prompt-iteration round, honest before/after (docs/evals.md), Sonnet baseline run once. All on claude-cli (subscription), sequential, 24 cases, 1 trial. Precision still misses targets (55% / 65%); review-v3 loses one major label (webhook-failure-swallowed). Generated section, badge and baseline.json...

## #50 docs: measured metrics in README and case study (T37) (2026-11-28)

v1.2 item 5 (repo side; the factory registry is updated at release). Replaces every 'pending / not measured' entry with values measured 2026-11-28: tests 1,169 unit + 30 e2e, coverage 95.9% lines (scope stated), eval results (review-v3 Haiku + Sonnet, plus the v2 before), axe 0 violations, Lighthouse, p95 latency and...

## #51 chore: code sweep (T38) (2026-11-28)

v1.2 item 6. Dead-code scan: tsc --noUnusedLocals/--noUnusedParameters on all 5 packages (1 hit, fixed) and an unreferenced-export scan over src/e2e/scripts (2 hits: unavailableEngine removed; E2E_POST_ALLOWLIST is used by playwright.config.ts). Also: local eval runs record gitSha via git rev-parse (2 tests),...

## #52 docs: demo screenshot sequence, real evals screenshot (T39) (2026-11-28)

v1.2 item 7. No GIF encoder is installed (no ffmpeg/ImageMagick/Pillow), so per scope the demo is a 6-frame screenshot sequence (Playwright, 1280x800, next start, fresh seeded DB, replay engine): dashboard, playground, tool trace, findings, run detail, evals. Frames checked visually (an earlier capture caught a...

## #53 chore: release v1.2.0 (2026-11-28)

Release bookkeeping for v1.2.0: build-log v1.2 section with branch ledger (T33-T39, #46-#52), plan v1.2 table, v1.2 retro, README badge v1.2.0, test counts re-measured on main (1,171 unit, 32 e2e; T37 had 30 e2e from a branch before T36), Built-with-agents lines. Docs only.

## #54 feat(web): Precision Console tokens, theme toggle and app shell (T40) (2026-11-29)

Part of v1.3 (design pass). Foundation for the per-screen tasks; no behavior or API changes. - `tokens.css` copied verbatim from the factory (prettier-ignored to stay byte-identical); `globals.css` maps tokens to Tailwind utilities, adds per-theme status text colors (lowest AA pair 4.54:1) and the type scale. - Geist...

## #55 feat(web): Precision Console UI primitives with component tests (T41) (2026-11-29)

Part of v1.3. Adds `components/ui`: Panel (named region, 36 px header), StatGroup/Stat (mono values), StatusPill/Tag (icon + label), risk bands + RiskMeter (inline ARIA meter) + RiskDial (flat 270° arc, from direction C), DataTable (34 px rows, captioned, keyboard-scrollable), Heatmap (per-case pass/fail, grouped,...

## #56 feat(web): Precision Console dashboard (T42) (2026-11-29)

Restyles the dashboard with PageHeader, Panels (budget, latency/cost charts, runs), StatGroup, DataTable, StatusPill/Tag/RiskMeter, EmptyState/ErrorState. No data or behavior changes. Kept: role=progressbar, budget-remaining, run-row, aria-current filter, Seed data text, exports SectionError and Skeleton (height...

## #57 feat(web): Precision Console evals page (T45) (2026-11-29)

Restyles /evals with Precision Console primitives. Presentation only; no data/API change. - Eval runs Panel: DataTable with ScoreBar vs per-model target, F1, clean/injection counts, cost, latency. data-testid eval-row-* and data-metric cells keep exact text. - Per model: per-case Heatmap (Defect/Clean/Injection) +...

## #58 feat(web): Precision Console review, run and posting components (T43) (2026-11-29)

Presentation only, tokens only (no palette classes left in these folders). - review: SeverityBadge/CategoryBadge on StatusPill/Tag; RiskGauge renders ui/RiskDial (riskLevel removed, no importers); CommentCard as a dense row (severity column, title + category tag, file:line mono right-aligned, body text-fg-2);...

## #59 feat(web): Precision Console playground and run detail (T44) (2026-11-29)

- Playground: PageBody/PageHeader, 320px Configuration panel (budget line, form, full-width primary Run review) beside the run output (EmptyState before a run, then trace, findings, post panel); stacked below lg. All labels, names, ids, aria and testids unchanged. - Run detail: mono h1 (repo #PR), PR URL + model Tag +...

## #60 feat(web): verification, axe and Lighthouse, refreshed screenshots (T46) (2026-11-29)

Part of v1.3 (design pass). - **axe**: new e2e checks for a theme pinned against the system theme (with reload: applied before hydration) and for 390 px (no horizontal scroll). 0 violations everywhere (34/34 e2e). - **Lighthouse 13.6** (production build, local): performance, accessibility, best practices 100 on every...

## #61 chore: release v1.3.0 (build log, ADR-051, retro, README, case study) (2026-11-29)

v1.3.0 design pass (T40-T46, #54-#60). Build log section and branch ledger, ADR-051 (Precision Console tokens copied verbatim), v1.3 retro, README badge/test counts/built-with-agents line, case study results. Measured: 1,219 unit + 34 e2e tests, coverage 95.9% lines (unchanged), axe 0 violations, Lighthouse...

## #62 docs: README and discoverability polish (v1.3.1) (2026-11-30)

Docs and assets only. README to the factory template, demo GIF, 60 s walkthrough, pnpm demo (verified in a clean clone), LICENSE, SECURITY, dependabot, llms.txt, package metadata, CLAUDE.md sync. ADR-052.

## #65 feat(evals): held-out test set v2 (42 PRs, TS/Python/Go) with a no-tuning guard (2026-11-30)

Make the eval honest: the 24 tuned cases become the dev set and a never-tuned test set measures generalisation.

## #66 feat(agent,evals): review-v4 confidence, Haiku critic, precision filter, Wilson/bootstrap stats (2026-11-30)

Raise precision without losing recall, and report it with intervals.

## #67 docs: v1.4.0 held-out results, intervals and precision trade-off (2026-11-30)

Publish the held-out and dev results with intervals and the honest trade-off.

## #69 feat(web): public demo mode guard (PUBLIC_DEMO=1) (2026-12-02)

Make the app safe to serve publicly: one switch, read-only by default-deny.

## #70 feat(web): demo replay, read-only DB and rate limit (2026-12-02)

Serve POST /api/runs from recordings only in demo mode, with no outbound call and no write.

## #71 feat(web): demo banner, replay-only UI, e2e and publish guide (2026-12-02)

Make demo mode visible and honest, prove it end to end, and give the owner the deploy steps.
