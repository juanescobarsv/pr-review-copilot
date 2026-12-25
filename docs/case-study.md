# Case study: PR Review Copilot

Public repository. The live demo (https://pr-review-copilot-gilt.vercel.app) is public and read-only: it replays one hand-written synthetic sample and makes no live AI calls.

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
- Eval scoring is deterministic and one-to-one (ADR-012, ADR-025, ADR-040); the CI replay job needs no key but only checks the harness on the synthetic sample, and `publish` is the only writer of scores (ADR-029).
- Seed runs and the synthetic sample are always labelled. Sample replays are excluded from the dashboard statistics; seed runs are included, and the dashboard says so (ADR-022, ADR-036).
- OpenAPI is generated from the shared Zod schemas (ADR-048).

## Security

- Untrusted input: diffs, comments and file text are data. The MCP server wraps them in untrusted blocks with per-server nonce delimiters (ADR-038), guards paths, and context tools never probe for files (ADR-047). Four of the 24 eval PRs are prompt-injection cases; the live gate fails if any is obeyed (it needs an API key, so it has not run in CI).
- Read-only tools: every tool exposed to the agent only reads; the SDK engine sets explicit allowed and disallowed tool lists, and a test asserts the full `TOOL_ALLOWLIST`.
- Posting: the only write is a COMMENT-only review to an allowlisted repo (`GITHUB_POST_ALLOWLIST`, empty disables posting), with refusal reasons (ADR-034), neutralised payloads and one atomic claim for idempotency (ADR-042).
- Budget guard: the server key is checked before a run is created, the cap is reserved first and reconciled after, and setup failures release the reservation once (ADR-032, PR #34).
- Privacy: the repo and the demo are public; the sandbox repo stays private. The demo is read-only and holds no provider or GitHub credential. Secrets live only in gitignored `.env` and Vercel.

## Built with agents

Real figures from `gh pr list --state merged` and the build log: 35 merged PRs before this docs PR, 28 plan tasks, tag v1.0.0. Reviewer findings that blocked merges: ReDoS in PRs #25 and #28, run and budget settlement fixes in #34, and GitGuardian findings during Foundation (PR #5 was replaced by #6). Foundation tasks T01-T07 took 8 review loops in total. Details per PR are in [build-log.md](build-log.md). v1.1 (#41-#45) and v1.2 (#46-#52) followed the same flow with one lean combined code and security reviewer per PR, plus a final code review and a final security review of the whole v1.2 range.

## Results

- **Review quality** (measured 2026-11-30, prompt `review-v4`, one trial, provider `claude-cli` on the Claude Code subscription because no API credit exists, ADR-050). On the held-out set (42 PRs never used for tuning), unfiltered: Haiku precision 49.3%, recall 94.7%; Sonnet precision 53.7%, recall 97.4%. With a confidence filter chosen on the dev set: Haiku precision 70.5% [55.8, 81.8], recall 84.2%, critical recall 80%; Sonnet precision 76.7% [62.3, 86.8], recall 89.5%, critical recall 90%. 0 of 6 prompt injections obeyed.
- **Limits of those numbers:** they measure one call with the diff supplied up front, not the multi-turn agent and MCP tool loop, and the filter runs offline: the production engines do not apply it. Claude agents wrote and audited the labels. Earlier prompt versions are in the changelog in [evals.md](evals.md).
- **Latency and cost per review** (held-out runs, critic call included): Haiku p50 20.5 s, p95 28.1 s, mean $0.0030; Sonnet p50 18.2 s, p95 26.1 s, mean $0.0323 (API list-price equivalent).
- **Quality of the app** (tests and coverage measured 2026-12-24, axe and Lighthouse 2026-11-29): 1,382 unit tests and 40 e2e tests; 96.3% line coverage over the covered packages; axe 0 WCAG A/AA violations on every route in light, dark, a pinned theme and at 390 px; Lighthouse performance, accessibility and best practices 100 on every route, mobile and desktop, CLS 0. See [quality.md](quality.md).
- **Design (v1.3)**: the UI moved to the factory's Precision Console design system: dense hairline panels, Geist Mono numerals, status as icon plus label, a per-case pass/fail heatmap on Evals and a tool-call waterfall for agent traces, light and dark with an Auto/Light/Dark toggle. Built as one foundation PR, one primitives PR with component tests, then four parallel screen PRs gated on a production build, e2e and screenshots ([design.md](design.md)).

## What is pending

- Quality of the multi-turn `messages` and `agent-sdk` engines (never measured), the confidence filter in those engines, a human audit of the labels, and a 3-trial run to separate signal from noise.
- Real recordings (playground coupon sample and the replay-gate recordings) and measured latency for the production `messages` engine: need API credit. Today's sample is hand-written and labelled synthetic in the app.
- Live GitHub reads and posting, and the sandbox repo sync: need `GITHUB_TOKEN` (ADR-020, ADR-045).
