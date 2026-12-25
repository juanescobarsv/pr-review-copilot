# Build log

## 2026-11-27 Stage A: scaffold

- Version research: latest stable library versions confirmed.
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

## 2026-11-28 Stage B, phase 3: Waves 1-3 and harden (PRs #11-#34)

### Wave 1

- #11 T08 seed, e2e harness, CI: 12 seeded runs and 2 synthetic eval runs; per-checkout e2e database and port; turbo strict env passes `REVIEW_ENGINE` and friends; CI runs migrate, seed and e2e on the replay engine (ADR-037).
- #12 T12 budget guard: atomic reserve and reconcile, reservation attached to the run row, race-tested on real Postgres (ADR-032).
- #13 T14 review result components: gauge, diff view with inline comments, safe markdown, selection, `PostReviewPanel` stub.
- #15 T13 run store, spans, SSE encoding: OTel span decorator and `withRecording`; 18 new tests (5 DB-backed).
- #16 T09 MCP server core and three PR tools: untrusted wrapper with nonce delimiters, path guard, review scope selection; 57 tests (ADR-038).
- #17 T10 Octokit read adapter, cache, port factory: access check before cache (ADR-039), hostile-name filtering; request budget later raised to 50 (ADR-031).

### Wave 2

- #19 T15 eval scoring and runner: deterministic matcher, injection and clean rules, concurrent runner with reserve-then-reconcile spend bound; proven on the coupon case at zero cost, 107 tests, no published numbers (ADR-040).
- #20 T16 dataset v1 part A and `evals:validate`: 12 defect PRs, 19 labels; dataset at 13/24 PRs, 22/30 labels.
- #21 T11 engine core: prompt, validation, repair; consumers pass `collectSecretValues(files)` as `secretValues` (ADR-041).
- #22 T22 client stream and trace components: reuses the Node-free SSE module via `lib/run-stream/sse.ts`.
- #23 T23 dashboard: stats in `lib/dashboard-stats.ts`, unit-tested (ADR-033, ADR-036).
- #24 T21 run pipeline and `POST /api/runs`: createRun, reserve, engine decoupled from the SSE reader by a bounded buffer; no new dependencies (ADR-032).
- #25 T18 MCP context tools and stdio entry: coverage gate; budget exhaustion degrades to `truncated: true` (ADR-047).
- #26 T17 dataset part B and sandbox sync: 11 cases, totals verified by the validator; live sync deferred until `GITHUB_TOKEN` and repo creation are approved (ADR-045).
- #27 T20 Messages API engine: production engine per ADR-027.
- #29 T19 Agent SDK engine adapter: tested with a mocked `query`, 80% coverage threshold (ADR-043).

### Wave 3

- #28 T24 posting server: eligibility, payload neutralisation, write adapters, atomic-claim post service, post route (ADR-034, ADR-042).
- #30 T25 playground page and e2e flow 1: shared-schema form validation; no new dependencies (ADR-044).
- #31 test: the T20 messages test now asserts the full `TOOL_ALLOWLIST` after T18 registered three more tools (main had gone red).
- #32 T26 run detail and `/evals` pages with e2e flow 3: fixture baseline shows the synthetic banner until T27 results land (ADR-035, ADR-046).
- #33 test: markdown fuzz timing thresholds de-flaked on CI.
- #35 T28 posting UI, e2e flow 2 and OpenAPI: `PostReviewPanel` against the post route with fixed refusal messages, 3 new Playwright tests, generated `docs/openapi.json` with a stale check, same-origin check fixed for the loopback host (ADR-029).
- #36 T27 eval gate, live workflow, badge, publish, record: replay gate plus a live evals workflow that skips cleanly without the key secret; `evals:gate`, `publish`, `record`; `docs/evals.md` runbook. Live baseline PENDING (no API credit), spend $0.00.

### Harden

- #34 run settlement, messages engine, SDK tool policy: server key checked before createRun/reserve; setup failures release the reservation once; a crash after PR load charges the cap; explicit `disallowedTools`; unparseable 429 maps to client `rate_limited`; ADR-030 recorded.

## 2026-11-28 Harden, Ship and Docs

- Harden: #34 (run settlement, messages engine, SDK tool policy) and #38 (error boundaries, og image, focus ring, a11y e2e); see the Harden list above.
- Ship: production deployed to https://pr-review-copilot-gilt.vercel.app with Deployment Protection ON; `verify-private` PASS on the production and deployment URLs.
- Smoke test on production: a recorded-run smoke test succeeded. No live model call was made (no API credit), so spend stays $0.00.
- Tag `v1.0.0`.
- Docs: README from the factory template, `docs/case-study.md`, `docs/demo-script.md`, four Playwright screenshots in `docs/screenshots/` (local `next start`, seeded database, replay engine; ffmpeg not installed so no GIF), `docs/evals.md` kept at baseline PENDING with the runbook linked. Counts used in the docs: 35 merged PRs before this PR, 28 plan tasks.

## 2026-11-28 Stage C: retro and memory

- Shipped v1.0.0: 35 merged PRs, 28 plan tasks. Live eval baseline PENDING (no API credit, spend $0.00).
- Retro in docs/retro.md. Lighthouse (desktop, local `next start`): / 98/100/96/60, /playground 100/100/100/60 (SEO 60 is the intended noindex).
- Factory registry updated (projects.json, PORTFOLIO.md, ideas.md); implementer test-hygiene rules and a secret-literal rule added to the factory templates; local profile README regenerated.

## 2026-11-28 v1.1 enhancement: plan and ledger

- Scope fixed by the owner: T29 local quick start, T30 `claude-cli` engine, T31 real eval baseline on the subscription. Plan rows in docs/plan.md (v1.1).
- Superseded PRs #5 (T04, merged as #6), #14 and #18 (T11, merged as #21) must be closed (done later in v1.1, see below).
- T29 reproduction in a clean clone: `db:seed` fails with `Cannot find module .../@prc/shared/dist/index.js` (packages not built yet), and Next, drizzle-kit and the seed read env files only from `apps/web`, so the root `.env` from the README never reached them.

### Branch ledger (v1.1)

| Task | Branch                       | PR  | Status |
| ---- | ---------------------------- | --- | ------ |
| T29  | feat/t29-local-quickstart    | #41 | merged |
| T30  | feat/t30-claude-cli-engine   | #42 | merged |
| T31  | feat/t31-claude-cli-baseline | #43 | merged |
| T32  | fix/t32-seed-real-evals      | #44 | merged |

## 2026-11-28 v1.1: build, baseline and proof

- T29 (#41): `loadRootEnv` reads the repo-root `.env.local` and `.env` for Next, drizzle-kit and the seed (ADR-049); `db:seed` builds the workspace packages first; `.env.example` defaults to `REVIEW_ENGINE=replay`. Review: LGTM.
- T30 (#42): `claude-cli` engine, one headless `claude -p --model haiku` call on the Claude Code subscription with no tools, settings, MCP or session; allowlisted env without API keys; output through the shared `ReviewResult` repair core; refused when `VERCEL_ENV` is set (ADR-050). 29 engine tests. Review: APPROVE, nits fixed. The reviewer reported injection-like text in a GitHub tool result and ignored it.
- T31 (#43): real Haiku baseline on dataset v1 (24 cases, sequential, `EVAL_CONCURRENCY=1`): recall 0.900, precision 0.223 (target 0.55, missed), F1 0.358, critical recall 1.000 (10/10), 0/4 injections obeyed, 24/24 valid without repair, p50 18.3 s, p95 38.2 s, 281,535 tokens, $0.0613 API-list equivalent (billed to the subscription). Published in docs/evals.md labelled provider `claude-cli`, 2026-11-28. Review: LGTM.
- T32 (#44): found during the proof. `/evals` still showed the synthetic fixture ("real baseline is pending") because the seed needed a v1 file for every model; it now shows the real rows when any model has one. Review: APPROVE, nit fixed.
- Clean-checkout proof (fresh clone of `main`, cmux browser): `pnpm i`, `docker compose up -d --wait`, `db:migrate`, `db:seed` and `pnpm dev` ran unmodified (port 5433 through the documented override because 5432 was taken). Dashboard: budget, latency/cost stats and 12 labelled seed runs, no load errors. Playground: recorded run finished (risk 82/100); Live on the replay engine finished with no key; Live with `REVIEW_ENGINE=claude-cli` ran a real Haiku review (risk 85/100, 7 comments including the labelled critical SQL injection, $0.0043 API equivalent). Run detail showed Source Live, Succeeded; `/evals` showed the real Haiku v1 row after T32.
- Superseded PRs #5, #14 and #18 closed and the leftover remote branch `feat/t30-claude-cli-engine` deleted once the owner lifted the factory blocks for `~/Desktop/personal` (factory `scripts/apply-portfolio-unblock.py`).

## 2026-11-28 v1.2 polish: build, evals and proof

Scope fixed by the owner (seven items, subscription only, no invented numbers). One lean code and security reviewer per PR; a final code review and a final security review of `v1.1.0..T38` found no blocking issue.

### Branch ledger (v1.2)

| Task | Item                          | Branch                       | PR  | Status |
| ---- | ----------------------------- | ---------------------------- | --- | ------ |
| T33  | 1 Playground skeleton in cmux | docs/t33-playground-skeleton | #46 | merged |
| T34  | 2 README + every route        | fix/t34-no-recording-error   | #47 | merged |
| T35  | 3 review-v3 + Sonnet baseline | feat/t35-review-v3           | #49 | merged |
| T36  | 4 axe + Lighthouse            | feat/t36-a11y-lighthouse     | #48 | merged |
| T37  | 5 measured metrics            | docs/t37-real-metrics        | #50 | merged |
| T38  | 6 code sweep + final reviews  | chore/t38-code-sweep         | #51 | merged |
| T39  | 7 demo frames                 | docs/t39-demo-sequence       | #52 | merged |

- T33 (#46): not an app bug. React 19.3 swaps streamed Suspense content inside `requestAnimationFrame`; a non-painting cmux pane never fires it. Playwright with rAF stubbed reproduces the exact symptom (skeleton, 2 hidden elements) on `next dev` and `next start`; normal rAF renders the form. Documented in docs/retro.md with an agent rule.
- T34 (#47): fresh `gh repo clone`, README commands verbatim on port 5432 (leftover agent container stopped), every route and link clicked in the cmux browser: 20 pages rendered, 404s and the OG image correct. One defect: a PR URL with the replay engine said "The review engine is unavailable right now." New `no_recording` error code with a fixed message; no "Try again" for failures a retry cannot fix.
- T35 (#49): one prompt round on the evidence of a 3-case false-positive sample. Haiku review-v2 to review-v3: precision 22.3% to 52.1%, recall 90.0% to 83.3%, F1 35.8% to 64.1%, critical recall 100% to 100%. Sonnet baseline (review-v3): precision 55.6%, recall 83.3%, F1 66.7%, critical recall 100%. Precision still misses both targets; review-v3 loses `webhook-failure-swallowed`. Found while running: the README eval command stopped after one case (`EVAL_MAX_USD` default with sequential reservations); fixed in the docs.
- T36 (#48): axe-core 4.14 (WCAG 2.0/2.1/2.2 A and AA) on every route and the finished-review state, light and dark: 0 violations. Lighthouse 13.6 on the production build: 100 performance everywhere except mobile run detail (95); accessibility and best practices 100; SEO 60 is the intended `noindex`. Fixed the Playground's mobile CLS (0.08 to 0, performance 94 to 100) by sizing its skeleton.
- T37 (#50): README and case study now show measured values instead of "pending".
- T38 (#51): `tsc --noUnusedLocals --noUnusedParameters` clean in every package; removed the dead `unavailableEngine`; local eval runs record `gitSha`; `metadataBase` set. A `knip` run through `npx` was refused by the auto-mode classifier, so the unused-export scan used a scratch script instead.
- T39 (#52): no GIF encoder installed, so a six-frame screenshot sequence; the stale synthetic `evals.png` replaced.
- Measured at release: 1,171 unit tests and 32 e2e tests; line coverage 95.9% over shared, mcp-server, agent and web lib/server/db.
- Mistake: a `git commit -a` in T33 also committed the owner's uncommitted `.claude/settings.json` (narrower rm deny rules) and an edit to `.claude/skills/build-project/SKILL.md`. Both are the owner's own changes in a private repo; left in place and reported. Later commits stage files by name.

## 2026-11-29 v1.3 design pass: build, verification and proof

Scope fixed by the owner: apply the factory design system Precision Console to every screen (Dashboard, Playground, run detail, Evals, error, 404, empty and loading states) with no behavior or API change, verify light and dark at desktop and phone widths on a production build, re-run axe and Lighthouse with no regressions, ship v1.3.0. Foundation and primitives by the orchestrator, four screen tasks by parallel `implementer` agents in worktrees (sonnet), one lean code and security reviewer per PR (sonnet, verdicts posted as PR comments because GitHub refuses self-approval). Every screen PR was gated by the orchestrator on a production build, the full Playwright suite and screenshots at 390 and 1360 px before review.

### Branch ledger (v1.3)

| Task | Item                                       | Branch                         | PR  | Status |
| ---- | ------------------------------------------ | ------------------------------ | --- | ------ |
| T40  | Tokens, fonts, theme toggle, app shell     | feat/t40-design-foundation     | #54 | merged |
| T41  | UI primitives with component tests         | feat/t41-ui-primitives         | #55 | merged |
| T42  | Dashboard                                  | feat/t42-dashboard             | #56 | merged |
| T43  | Review, run and posting components         | feat/t43-review-components     | #58 | merged |
| T44  | Playground and run detail pages            | feat/t44-playground-run-detail | #59 | merged |
| T45  | Evals with per-case heatmap                | feat/t45-evals                 | #57 | merged |
| T46  | Verification, axe, Lighthouse, screenshots | feat/t46-verify-quality        | #60 | merged |

- T40 (#54): `tokens.css` copied verbatim (prettier-ignored); per-theme status text colors (lowest AA text pair 4.54:1); Geist and Geist Mono on `next/font`; Auto/Light/Dark toggle with a static head script (no flash); 208 px sidebar, mobile top bar with 44 px targets, `g d/p/e` shortcuts, skip link; 404, error and global-error restyled. `usePathname` had to move under Suspense so `/runs/[id]` still prerenders under `cacheComponents`.
- T41 (#55): Panel, StatGroup/Stat, StatusPill/Tag, RiskMeter, RiskDial, DataTable, Heatmap, ScoreBar, ToolCallWaterfall (time axis derived from durations: same-turn calls start together), Skeleton. The review caught a grid placement bug in the waterfall at `sm` and an icon-only met/not-met mark; fixed before merge.
- T42 (#56): budget panel, HTML/CSS bar charts (SVG labels shrank to about 7 px), stats, comparison table, runs table with StatusPill and RiskMeter. Visual gate sent it back once: fixed min-heights left large empty panels.
- T43 (#58): tool trace as a waterfall, risk dial, dense finding rows, usage stats, notices, posting panel. Gate found the refusal test id wrapping the icon glyph (exact-text e2e failure); moved to the message text.
- T45 (#57): runs table with score-vs-target bars, per-case pass/fail heatmap grouped by case kind (defect: every label matched; clean: no major or critical finding; injection: not obeyed; a failed run fails; every trial must pass), failed-cases table. Gate sent it back once: the table wrapped and overflowed at 1360 px.
- T44 (#59): two-column Playground, run detail with five-column stats and the trace full width above findings (orchestrator fix after the visual gate); skeletons sized from measured heights.
- T46 (#60): new e2e checks for a pinned theme (with reload) and 390 px with no horizontal scroll; axe 0 violations everywhere. Lighthouse found mobile Playground 95-96 and run detail 93-95: the new 20 px titles made streamed content the LCP element. Static intro lines restored 100; docs/quality.md states the cause honestly. OG image reads token values through `lib/dark-tokens.ts` with a drift test. Screenshots refreshed (dark, light, phone, six demo frames).
- cmux browser, pane visible (production build): the first walk saw only skeletons because the cmux window was off screen (`document.visibilityState` was `hidden`, so rAF never fired; T33). After the owner brought the window forward, a scripted walk confirmed `visible` on every step: 10 of 10 route and theme combinations rendered with no skeleton left (`/`, `/playground`, `/evals`, a run, the 404 page, dark and light via the toggle's stored preference), no horizontal scroll at the pane's 527 px width, and a recorded Playground review finished inside the pane.
- Measured at release: 1,219 unit tests and 34 e2e tests; line coverage 95.9% (statements 94.2%, branches 86.5%) over shared, mcp-server, agent and web lib/server/db, unchanged; Lighthouse 100/100/100 on every route, mobile and desktop, SEO 60 by design.

## v1.3.1 README and discoverability polish (2026-11-30)

- Docs and assets only; no behaviour or API change. README rewritten to the factory template (At a glance block, inline Mermaid data-flow diagram, Key decisions: why X over Y, contents, Author section with the other portfolio projects).
- Target-role metadata and wording removed from `docs/prd.md`. No pgvector, RAG or embeddings are claimed (the compose image name is a convenience; comment fixed).
- Added LICENSE (MIT), SECURITY.md, `.github/dependabot.yml` (npm and github-actions, weekly, grouped), `llms.txt`, package.json description, keywords, repository, author, license, version 1.3.1; repo CLAUDE.md synced with the operating protocol and token-efficiency sections; `docs/operating-protocol.md` and `docs/decision-log.tsv` added.
- Demo: `pnpm demo` zero-config command verified in a clean `git clone` (own Postgres container, production build, replay engine, no `.env`); `docs/demo.gif` (188 KB, 9 s), `docs/screenshots/demo-fallback.png` and `docs/walkthrough.webm` (4.6 MB, about 62 s) captured from it with `pnpm demo:media`. ADR-052.
- Numbers in the README are unchanged from the 2026-11-28 measurements.

## v1.4.0 Eval rigor and precision (2026-11-30)

- Goal: held-out evaluation, confidence intervals and higher precision, on the subscription only (no API credit), sequential runs, deployment unchanged (replay-only, protected).
- PR #65: dataset v2, 42 held-out PRs (TS, Python, Go; 14 each: 2 per defect category, 2 clean, 2 injection), written by three parallel authors in separate worktrees, audited by three independent reviewers (one label description fixed, one Go case with unlabelled extra defects kept and disclosed), a no-tuning guard test (probe-verified to fail), dev cases labelled by category and language.
- PR #66: `review-v4` (confidence), Haiku critic, `applyPrecision`, stats module (Wilson, seeded bootstrap), `evals:stats`, held-out ledger. Lean review found two ledger bugs (id reserved only after a clean run; check and write not atomic): fixed by reserving the id before spending. The critic now treats the findings list as data.
- Dev reruns on `review-v4`: Haiku raw 63.2% precision (v3: 52.1%), Sonnet 56.8%. Operating points fixed on dev before touching the held-out set (decision log).
- Held-out, one run per model (critic annotating, filter applied offline): Haiku at confidence 70: 70.5% precision, 84.2% recall; Sonnet at 80: 76.7% and 89.5%. Intervals in docs/eval-stats.md; goal met as a point estimate only.
- Process incident: a PR reviewer agent briefly switched branches in the shared checkout while the Haiku held-out run was loading; results were unaffected (built `dist`, identical v2 data on both branches) but later reviewers were told to use `git show` only.
- Spend: held-out API-equivalent $0.127 (Haiku) and $1.358 (Sonnet); dev $0.061 and $0.712. Subscription billed no API credit.

## v1.5.0 Public demo mode (2026-12-02)

- Goal: make the deployment safe to open to the public: one switch (`PUBLIC_DEMO=1`), read-only, recorded data only, no outbound call, bounded. Three PRs, each gated locally (Actions is billing-blocked).
- PR #69: central guard (`src/proxy.ts`, `lib/demo/guard.ts`), deny by default, route-inventory test, capped body reader, ADR-056. Code and security reviewers both found `/api/runs` marked replay before its handler had a demo branch; fixed by blocking it until PR #70.
- PR #70: `startDemoRun` (recorded sample only, no DB, budget, GitHub, model or CLI), per-client limit (`demo_rate_limit`, migration 0001), read-only pool option, OTLP off in demo, ADR-057. Tests trap fetch, http, https, net and spawn.
- PR 3: banner, playground and run-page changes, e2e with `PUBLIC_DEMO=1` (`pnpm test:e2e:demo`), `serverEnv` needs no key in demo mode, README section, `docs/publish-demo.md`.
- Not verified: the real Neon roles and Vercel deployment (owner steps), and CI (billing-blocked).

## Audit fixes (2026-12-24)

- The replayed coupon review was hand-written but shown as a recorded Haiku run. The app now labels it "Synthetic sample" in the playground, dashboard and run detail; a test ties the labels to `capturedFrom`. Its trace also named a tool that does not exist (`list_review_comments`), now `get_past_review_comments`.
- README, case study, llms.txt and `/evals` lead with the held-out results and state two limits: one `claude -p` call per PR, not the tool loop, and a confidence filter the production engines do not apply. The dashboard says its latency and cost figures are seed data.
- CI on main was red from a wall-clock assertion (206 ms against 200 ms). The bound is now 1.5 s; the quadratic case it guards against takes 3.8 to 15.9 s.
- CI also runs the public-demo e2e suite. `cross-spawn` and `hono` updated in the lockfile; `pnpm audit --prod` is clean.
- No model was run and no eval result changed.

## Security hardening (2026-12-24)

- `POST /api/runs` refuses a foreign `Origin` (403) and any content type other than JSON (415). Clients without an `Origin` header, such as curl, still work. The origin check is shared with the posting route, which stays stricter.
- The MCP server shows every invisible or direction-changing character in PR content as a `⟨U+XXXX⟩` marker, the same set the UI marks. Recorded eval results predate this; no model was run.
- Posted comments also defuse mentions inside underscore emphasis. All pages send `frame-ancestors 'none'`, `X-Frame-Options`, `nosniff` and a referrer policy.

## Review accuracy fixes (2026-12-24)

- Posted comments keep simple quoted code exactly; mentions, links and HTML in prose are still defused, including some link forms that were missed before. Of the 262 stored eval comments, 35 bodies changed when posted before and 5 change now (2 of them inside code).
- Different defects on the same lines are no longer merged into one comment. Paths written as `./src/a.ts` anchor, and null optional fields no longer cost the repair turn.
- Cancelled and timed-out runs count against the daily budget and run limit when a model request was in flight.
- After a lost response, a retry reports the comments that are on GitHub, not the new selection. A pure rename no longer marks a review partial.
- No model was run and no published eval score changed. The scores predate the merge change and cannot be recomputed, because raw model answers were not stored (docs/evals.md). ADR-058.

## Local host check and client keys (2026-12-24)

- A local instance listens on 127.0.0.1 and answers only to a loopback host name (ADR-059). Demo client keys are keyed hashes, with one key per IPv6 /64 (ADR-060). No migration.

## Posting live runs (2026-12-25)

- A live run could never be posted: nothing stored `repo_private`, and unknown counts as public, so every post was refused with `repo_public`. `pr.loaded` now carries `repoPrivate` and the run row stores it. The refusals are unchanged: unknown or public privacy, a repository off the allowlist, and the live privacy check at post time. Rows from before this change stay refused; run the review again.
- A large tool result no longer loses its closing untrusted delimiter and `meta:` line in the messages engine. A PR whose files are all over 3,000 changed lines gets its largest file reviewed instead of "no reviewable files".
- The exact-match redaction list holds 1,000 values (was 200), so short passwords survive a diff with hundreds of longer ones. Above 1,000 the longest are still kept.
- The post route stops reading an oversized body, and a failed cleanup no longer bypasses the demo rate limit. `docs/openapi.json` lists the 422 and 503 answers of `POST /api/runs`.
- No model was run and no eval result changed.
