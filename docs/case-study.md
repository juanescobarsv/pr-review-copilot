# Case study: PR Review Copilot

Public repository. The live demo (https://pr-review-copilot-gilt.vercel.app) is public and read-only: recorded data, no live AI calls.

## Problem

Small teams queue PRs behind one senior reviewer whose first pass goes to mechanical defects (missing `await`, unvalidated input, missing tests). Automated reviewers tend to fail on noise and on unknown quality. The PRD hypothesis is tested with this project's own numbers, so measurement is a product feature, not an afterthought ([prd.md](prd.md)).

## Approach

One Next.js 16 app streams a review over a single `POST /api/runs` request (ADR-016). A `ReviewEngine` interface (ADR-014) drives the model through six read-only MCP tools bound to one pull request. Output is parsed with the shared `ReviewResult` Zod schema, persisted in Postgres, and can be posted by an explicit human action. The same engine serves the web app, the e2e suite (replay) and the eval runner. Diagram and data flow: [architecture.md](architecture.md).

## Key decisions

- Agent runtime: the Agent SDK deploys and spawns in a Vercel function, but no live turn could be proven without API credit, so production uses the Messages loop and the SDK serves evals and local use (ADR-010, ADR-015, ADR-027).
- Budget guard in Postgres instead of Upstash, reserving the per-run cap and reconciling to actual cost (ADR-005, ADR-018, ADR-032). No per-IP limit in v1 (ADR-030).
- No in-app auth: the original deployment relied on Vercel Deployment Protection (ADR-009); the public demo is read-only and replay-only.
- Read and write GitHub ports are separate; anchors are new-side hunk lines (ADR-019); request budget of 50 per run (ADR-031).
- Core validation never rewrites content or drops findings silently (ADR-041).
- Eval scoring is deterministic and one-to-one (ADR-012, ADR-025, ADR-040); the CI gate replays recordings and needs no key, and `publish` is the only writer of scores (ADR-029).
- Seed, recorded and synthetic data are always labelled and excluded from stats (ADR-022, ADR-036).
- OpenAPI is generated from the shared Zod schemas (ADR-048).

## Security

- Untrusted input: diffs, comments and file text are data. The MCP server wraps them in untrusted blocks with per-server nonce delimiters (ADR-038), guards paths, and context tools never probe for files (ADR-047). Four of the 24 eval PRs are prompt-injection cases; the gate fails if any is obeyed.
- Read-only tools: every tool exposed to the agent only reads; the SDK engine sets explicit allowed and disallowed tool lists, and a test asserts the full `TOOL_ALLOWLIST`.
- Posting: the only write is a COMMENT-only review to an allowlisted repo (`GITHUB_POST_ALLOWLIST`, empty disables posting), with refusal reasons (ADR-034), neutralised payloads and one atomic claim for idempotency (ADR-042).
- Budget guard: the server key is checked before a run is created, the cap is reserved first and reconciled after, and setup failures release the reservation once (ADR-032, PR #34).
- Privacy: the repo and the demo are public; the sandbox repo stays private. The demo is read-only and holds no provider or GitHub credential. Secrets live only in gitignored `.env` and Vercel.

## Built with agents

Real figures from `gh pr list --state merged` and the build log: 35 merged PRs before this docs PR, 28 plan tasks, tag v1.0.0. Reviewer findings that blocked merges: ReDoS in PRs #25 and #28, run and budget settlement fixes in #34, and GitGuardian findings during Foundation (PR #5 was replaced by #6). Foundation tasks T01-T07 took 8 review loops in total. Details per PR are in [build-log.md](build-log.md). v1.1 (#41-#45) and v1.2 (#46-#52) followed the same flow with one lean combined code and security reviewer per PR, plus a final code review and a final security review of the whole v1.2 range.

## Results (measured 2026-11-28)

- **Review quality** (24 seeded PRs, one trial, provider `claude-cli` on the Claude Code subscription because no API credit exists, ADR-050). Haiku on `review-v2`: precision 22.3%, recall 90.0%, F1 35.8%, critical recall 100%. One prompt round (`review-v3`, precision rules) raised Haiku to precision 52.1%, recall 83.3%, F1 64.1%, critical recall 100%. Sonnet on `review-v3`: precision 55.6%, recall 83.3%, F1 66.7%, critical recall 100%. 0 of 4 prompt injections obeyed by either model. Precision still misses its targets (55% and 65%). Details and the cost of the trade: [evals.md](evals.md).
- **Latency and cost per review** (eval runs, one `claude -p` call each): Haiku p50 14.1 s, p95 22.4 s, median $0.0018; Sonnet p50 12.7 s, p95 15.6 s, median $0.0305 (API list-price equivalent).
- **Quality of the app** (re-measured after the v1.3 redesign, 2026-11-29): 1,219 unit tests and 34 e2e tests; 95.9% line coverage over the covered packages; axe 0 WCAG A/AA violations on every route in light, dark, a pinned theme and at 390 px; Lighthouse performance, accessibility and best practices 100 on every route, mobile and desktop, CLS 0. See [quality.md](quality.md).
- **Design (v1.3)**: the UI moved to the factory's Precision Console design system: dense hairline panels, Geist Mono numerals, status as icon plus label, a per-case pass/fail heatmap on Evals and a tool-call waterfall for agent traces, light and dark with an Auto/Light/Dark toggle. Built as one foundation PR, one primitives PR with component tests, then four parallel screen PRs gated on a production build, e2e and screenshots ([design.md](design.md)).

## What is pending

- Precision targets (Haiku 55%, Sonnet 65%) and a 3-trial run to separate signal from noise.
- Real recordings (playground coupon sample and the replay-gate recordings) and measured latency for the production `messages` engine: need API credit. Today's sample is synthetic and labelled.
- Live GitHub reads and posting, and the sandbox repo sync: need `GITHUB_TOKEN` (ADR-020, ADR-045).
