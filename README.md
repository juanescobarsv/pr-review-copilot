# PR Review Copilot: a pull request reviewer with measured quality

Reviews pull requests with Claude. On 42 synthetic PRs it was never tuned on, with one model call per PR and no filter, Sonnet found 97% of the labelled issues, and about half of what it reported was correct.

![evals badge](docs/badges/evals.svg) ![version](https://img.shields.io/badge/version-v1.4.0-blue) ![license](https://img.shields.io/badge/license-MIT-green)

> **Portfolio:** this is one of ten projects. Case studies, architecture diagrams and proof for all of them: https://juanescobar.vercel.app

> **Public repository.** Live demo: https://pr-review-copilot-gilt.vercel.app (public, read-only, no live AI calls). The review it replays is a synthetic sample: written by hand to show the format, not captured from a model, and labelled so in the app. The GIF, screenshots and walkthrough below show the same sample.

![Demo: the synthetic coupon sample is replayed; the tool-call trace, a critical SQL-injection finding with risk score 82, the persisted run detail and the evals baselines.](docs/demo.gif)

Static fallback: [findings screenshot](docs/screenshots/demo-fallback.png). 60-second walkthrough (Playwright video): [docs/walkthrough.webm](docs/walkthrough.webm).

## At a glance

- **What it is:** a pull request reviewer built on the Claude Agent SDK and a custom Model Context Protocol (MCP) server, returning Zod-validated, line-level findings with a 0-100 risk score.
- **Problem it solves:** small teams queue PRs behind one reviewer whose first pass goes to mechanical defects, and review bots fail on noise and unknown quality.
- **Key capabilities:** streamed review over Server-Sent Events (SSE) with a live tool-call trace; six read-only MCP tools bound to one PR; structured outputs with one repair turn; idempotent COMMENT-only posting; daily budget guard.
- **Tech stack:** TypeScript 5.9 (strict), Next.js 16, React 19, Tailwind 4, Claude Agent SDK, Anthropic Messages API, Model Context Protocol (MCP) TypeScript SDK, tool use, structured outputs, Zod 4, Postgres (Neon, Docker locally), Drizzle ORM, OpenTelemetry, Vitest, Playwright, pnpm workspaces, Turborepo, GitHub Actions, Vercel.
- **Results (held-out set of 42 PRs never used for tuning, prompt `review-v4`, one trial, measured 2026-11-30; 95% intervals):**
  - Without a filter: Haiku precision 49.3% [38.0, 60.7], recall 94.7%; Sonnet precision 53.7% [41.9, 65.1], recall 97.4%.
  - With a confidence filter chosen on the dev set: Haiku precision 70.5% [55.8, 81.8], recall 84.2%, critical recall 80% (8 of 10); Sonnet precision 76.7% [62.3, 86.8], recall 89.5%, critical recall 90% (9 of 10). 0 of 6 prompt injections obeyed.
- **What these scores measure:** a single `claude -p` call with the diff supplied up front, not the multi-turn agent and MCP tool loop. The confidence filter is applied offline to the stored reviews; the production `messages` and `agent-sdk` engines do not apply it, so the unfiltered rows are the closer guide to their output. Details: [docs/evals.md](docs/evals.md).
- **Tests (2026-12-24):** 1,382 unit tests, 40 Playwright e2e tests (35 on the full app, 5 on the public demo mode); line coverage 96.3%.
- **Status and version:** v1.4.0 (2026-11-30), plus the public demo mode added 2026-12-02.
- **Data:** synthetic. Dashboard runs are invented seed data (their latency and cost included) and the playground review is a hand-written sample; both are labelled in the app. The eval PRs and labels were written by Claude agents and audited by other Claude agents, not by a human. Eval scores are real model runs on those PRs.
- **Public demo mode:** `PUBLIC_DEMO=1` makes the app read-only and replay-only: one synthetic sample, no live review, no outbound call. Off by default (see [Public demo mode](#public-demo-mode)).
- **Where to look:** [Case study](docs/case-study.md) · [Architecture](docs/architecture.md) · [Decisions](docs/decisions.md) · [Evals](docs/evals.md) · [Build log](docs/build-log.md)

## Contents

[Why this exists](#why-this-exists) · [Features](#features) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Key decisions](#key-decisions-why-x-over-y) · [Tech stack](#tech-stack) · [Quality](#quality) · [Built with agents](#built-with-agents) · [Run locally](#run-locally-in-under-5-minutes) · [Public demo mode](#public-demo-mode) · [Trade-offs](#trade-offs-and-what-i-would-do-next) · [Author](#author)

## Why this exists

Small teams queue PRs behind one senior reviewer whose first pass goes to mechanical defects. Review bots fail on noise and unknown quality. This project builds a repo-aware reviewer and treats its measurement (precision, recall, cost, latency) as part of the product. See [docs/case-study.md](docs/case-study.md).

## Features

- Streams a review over one `POST /api/runs` request (SSE) with a live trace of tool calls.
- Six read-only MCP tools bound to a single PR; PR content is treated as untrusted data.
- Every model output is parsed with the `ReviewResult` Zod schema; invalid output gets one repair turn.
- Optional posting of selected findings as a COMMENT-only review to an allowlisted repo, idempotent through one atomic claim.
- Daily budget guard in Postgres (reserve, then reconcile to actual cost) plus a per-run cap.
- Dashboard with latency, cost and cache-read statistics; run detail pages; `/evals` page.
- Eval suite: 24 seeded PRs, a held-out set of 42, deterministic scoring and a published badge. The CI replay job checks the harness and gate wiring on the synthetic sample; it does not measure model quality.

## Screenshots

Taken with Playwright against a local `next start` with the seeded database and the replay engine. Seed runs and the sample replay are synthetic and labelled so in the UI; only the Evals page shows measured results. The UI follows the **Precision Console** design system (dark-first with a full light theme, Auto/Light/Dark toggle; see [docs/design.md](docs/design.md)).

| Playground after the synthetic sample          | Run detail                                     | Evals (per-case heatmap)             |
| ---------------------------------------------- | ---------------------------------------------- | ------------------------------------ |
| ![Playground](docs/screenshots/playground.png) | ![Run detail](docs/screenshots/run-detail.png) | ![Evals](docs/screenshots/evals.png) |

| Light theme                                               | Light theme                                       | Phone (390 px)                                                     |
| --------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| ![Dashboard, light](docs/screenshots/light/dashboard.png) | ![Evals, light](docs/screenshots/light/evals.png) | ![Playground, phone](docs/screenshots/mobile/playground-light.png) |

The animated demo at the top is captured live from the seeded production build (`pnpm demo:media`); older still frames are in [docs/screenshots/demo/](docs/screenshots/demo/), and the storyboard is [docs/demo-script.md](docs/demo-script.md).

## Architecture

```mermaid
flowchart LR
  user["Browser: dashboard, playground, run detail, evals"]
  subgraph web["apps/web (Next.js 16, public read-only demo)"]
    api["POST /api/runs (SSE)"]
    guard["Budget guard + run store"]
  end
  engine["ReviewEngine: agent-sdk, messages, replay, claude-cli"]
  mcp["repo-context MCP server: 6 read-only tools, one PR"]
  gh["GitHub read adapter (Octokit) or fixture"]
  model["Claude model (Haiku default, Sonnet opt-in)"]
  db[("Postgres: review_runs, daily_budget, eval_runs")]
  user -->|"start review, receive events"| api
  api --> guard
  guard <-->|"reserve, reconcile, persist"| db
  api --> engine
  engine <-->|"tool use"| model
  engine -->|"tool calls"| mcp
  mcp --> gh
  engine -->|"ReviewResult (Zod-validated)"| api
```

The same `ReviewEngine` event stream serves the web app, the e2e suite (recorded events) and the eval runner. Detailed diagrams of every component and trust boundary are in [docs/architecture.md](docs/architecture.md); the ADR log is [docs/decisions.md](docs/decisions.md).

- `apps/web`: dashboard, playground, run detail, evals, run and post routes.
- `packages/shared`: Zod contracts used by every package.
- `packages/mcp-server`: `repo-context` MCP server, GitHub read adapter, fixture adapter, cache.
- `packages/agent`: `ReviewEngine` seam with `agent-sdk`, `messages`, `replay` and `claude-cli` engines.
- `packages/evals` and `evals/dataset/v1`: runner, scoring, gate, badge and publisher.

## Key decisions: why X over Y

- **Messages loop in production, `claude-cli` for evals and local Live mode** instead of the Agent SDK everywhere: the SDK deploys on Vercel but no live turn could be proven without API credit, so its engine is unmeasured ([ADR-027](docs/decisions.md), [ADR-050](docs/decisions.md)).
- **Budget guard in Postgres** instead of Upstash or per-IP rate limiting: one table reserves and reconciles the daily spend, with no extra service, and the deployment is already gated ([ADR-005](docs/decisions.md), [ADR-018](docs/decisions.md)).
- **No in-app auth:** the original demo was private and invite-only (ADR-009). The public demo is read-only and replay-only, so there is still nothing to log in to.
- **Per-server nonce delimiters around PR content** instead of fixed markers: a diff cannot forge a closing line it cannot predict, which keeps untrusted text as data ([ADR-038](docs/decisions.md)).
- **A custom deterministic eval runner** instead of promptfoo: exact control of the matching rule (same path, line within 3, accepted category) and of spend ([ADR-012](docs/decisions.md)).

## Tech stack

- App: Next.js 16, React 19, Tailwind 4, TypeScript 5.9 strict.
- Agent: Claude Agent SDK, Anthropic Messages API, `@modelcontextprotocol/sdk`, Zod.
- Data: Postgres (Neon in the cloud, Docker locally), Drizzle.
- Quality: Vitest, Playwright, ESLint, Prettier, OpenTelemetry spans.
- Tooling: pnpm workspaces, Turborepo, GitHub Actions, Vercel.

## Quality

| Metric                       | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tests / coverage             | 1,382 unit tests in 5 packages plus 40 Playwright e2e tests (35 on the full app, 5 on the public demo mode), measured 2026-12-24. Line coverage 96.3% (statements 94.4%, branches 86.9%) over `shared`, `mcp-server`, `agent` and the web app's `lib`, `server` and `db`; the `evals` package is not instrumented. CI runs typecheck, lint, tests, build and e2e on every PR                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Eval results                 | Prompt `review-v4`, provider `claude-cli` (one call per PR, no tool loop), 2026-11-30, one trial. Held-out set (42 PRs in TypeScript, Python and Go, never tuned on), at a confidence bar chosen on the dev set: Haiku precision 70.5% (95% interval 55.8-81.8), recall 84.2% (69.6-92.6), critical recall 80.0% (49.0-94.3); Sonnet precision 76.7% (62.3-86.8), recall 89.5% (75.9-95.8), critical recall 90.0% (59.6-98.2). Without the filter, which the production engines do not apply, precision is 49.3% and 53.7% and critical recall is 90.0% for both. Both filtered point estimates pass the 70% goal, but the intervals do not show it conclusively and do not separate the two models. 0/6 injections obeyed. Measured before a 2026-12-24 change to how repeated findings are merged; the scores cannot be recomputed from the stored runs. The badge shows the unfiltered F1 on the dev set (24 PRs the prompt was tuned on). See [docs/evals.md](docs/evals.md) and [docs/eval-stats.md](docs/eval-stats.md) |
| Accessibility                | axe-core (WCAG 2.0/2.1/2.2 A and AA): 0 violations on every route, light and dark, with a pinned theme and at 390 px ([docs/quality.md](docs/quality.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Lighthouse                   | Production build, mobile and desktop: performance, accessibility and best practices 100 on every route, CLS 0, measured 2026-11-29. SEO was 60 then because every page was `noindex`; the public demo is indexable now and SEO was not re-measured ([docs/quality.md](docs/quality.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| p95 latency, cost per review | From the held-out eval runs (one `claude -p` call per review plus the critic call): Haiku p95 28.1 s, mean $0.0030; Sonnet p95 26.1 s, mean $0.0323 (API list-price equivalent; billed to the subscription). The production `messages` engine has no measured real runs (no API credit); dashboard figures in the screenshots are labelled seed data                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Reproduce the eval numbers (Claude Code installed and logged in, no API key): `EVAL_ENGINE=claude-cli EVAL_SUBSET=full EVAL_CONCURRENCY=1 EVAL_TIMEOUT_MS=3600000 EVAL_MAX_USD=10 EVAL_MODEL=claude-haiku-5-5 EVAL_CRITIC=1 EVAL_DATASET=v1 pnpm --filter @prc/evals evals`, then `pnpm --filter @prc/evals evals:stats v1 ../../evals/results/v1/claude-haiku-5-5.reviews.json --min-confidence 70`. The held-out set (`EVAL_DATASET=v2`) needs a fresh `EVAL_CONFIG_ID` and runs once per id.

Engineering rigor in the repo: `docker-compose.yml` (local Postgres), GitHub Actions CI (`.github/workflows/ci.yml`: typecheck, lint, tests, build and Playwright e2e on every PR) and the eval workflow (`.github/workflows/evals.yml`; without an API key only the replay harness check runs), Dependabot (`.github/dependabot.yml`), [LICENSE](LICENSE) (MIT) and [SECURITY.md](SECURITY.md).

## Built with agents

The project was built by an orchestrated set of Claude agents under the factory workflow: an architect wrote the PRD-derived plan, builders implemented one task per PR, and each PR went through CI, an e2e verifier for UI changes, and a code reviewer plus a security reviewer before a squash merge. The owner made the product and spend decisions and resolved blockers. Real numbers, from `gh pr list --state merged` and [docs/build-log.md](docs/build-log.md):

- 35 merged PRs at `v1.0.0`; v1.1 added #41-#45 (local quick start, `claude-cli` engine, real Haiku baseline); v1.2 added #46-#52 (route walk fixes, prompt `review-v3` and the Sonnet baseline, axe and Lighthouse, measured metrics, code sweep, demo frames); v1.3 added #54-#60 (Precision Console design system on every screen: tokens, theme toggle, UI primitives, per-case eval heatmap, tool-call waterfall, risk dial); tag `v1.3.0`; v1.4 added #65-#67 (held-out test set, `review-v4` confidence and critic, statistics with intervals); tag `v1.4.0`.
- 28 plan tasks (ADR-026 explains why 28 and not fewer).
- Review loops on Foundation tasks T01-T07: 8 loops across 7 tasks.
- Reviewer blockers caught before merge: ReDoS findings in PRs #25 and #28, run and budget settlement fixes in PR #34, and GitGuardian findings during Foundation (a CI test password in an intermediate commit, which led to PR #5 being replaced by #6).
- Build-log entries: Stage A, Stage B phases 1-3 and Harden, Ship and Docs.

## Run locally in under 5 minutes

**Zero-config demo (Docker and Node only, no API keys, replay mode):**

```bash
pnpm demo        # or: node scripts/demo.mjs
```

It installs dependencies, starts Postgres with Docker Compose, migrates, seeds the labelled demo data, builds the app and serves the production build on http://localhost:3000 with the synthetic review sample. It writes no `.env` file. If a port is taken: `PRC_DB_PORT=5433 DEMO_PORT=3001 pnpm demo`. Stop with Ctrl+C, then `docker compose down`. Verified in a clean `git clone` on 2026-11-30.

60-second walkthrough (Playwright video, 1280x800): [docs/walkthrough.webm](docs/walkthrough.webm), following [docs/demo-script.md](docs/demo-script.md). To re-record the GIF and the video against a running demo: `pnpm exec playwright install chromium && pnpm demo:media`.

**Development setup.** Needs Node 22.12+, pnpm and Docker. Run everything from the repo root; one `.env` at the root configures the app, drizzle-kit and the seed script.

```bash
pnpm i && cp .env.example .env
# in .env set DATABASE_URL=postgres://prc:prc@localhost:5432/prc
#        and DATABASE_URL_TEST=postgres://prc:prc@localhost:5432/postgres
docker compose up -d --wait
pnpm --filter @prc/web db:migrate
pnpm --filter @prc/web db:seed   # builds the workspace packages first
pnpm dev                         # http://localhost:3000
```

The app has no login, so a local instance listens on 127.0.0.1 only and answers only to `localhost`, `127.0.0.1` or `[::1]` (ADR-059).

The dashboard shows the labelled seed runs. The example env file sets `REVIEW_ENGINE=replay`, so the playground replays the synthetic sample, and Live mode replays it too, with no model key. Live reviews need `ANTHROPIC_API_KEY_DEMO`; live GitHub reads and posting need `GITHUB_TOKEN`. If port 5432 is taken, set `PRC_DB_PORT=5433` and use port 5433 in both URLs. Checks: `pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm test:e2e`.

**Live reviews on your Claude subscription (no API key).** With Claude Code installed and logged in, set `REVIEW_ENGINE=claude-cli`; Live mode in the playground then runs `claude -p --model haiku` headless (ADR-050). Evals use the same engine: `EVAL_ENGINE=claude-cli EVAL_SUBSET=full EVAL_CONCURRENCY=1 EVAL_TIMEOUT_MS=3600000 EVAL_MAX_USD=5 pnpm evals` (`EVAL_MODEL=claude-sonnet-5-5` for Sonnet; without `EVAL_MAX_USD` the $0.50 default stops after one case). This engine is local only; the deployed demo replays the synthetic sample.

## Public demo mode

`PUBLIC_DEMO=1` (default off) is for a deployment anyone can open. A persistent banner reads "Public demo: read-only, no live model calls". It does three things and claims nothing more:

- **Read-only.** `src/proxy.ts` refuses every mutating request with `403 {"error":"demo_read_only"}`; only reads and the replay route pass, and a new route is denied until classified (test-enforced). The database role must be read-only too.
- **Replay only.** The playground replays the synthetic sample from the repo. A PR that has no recording gets a message saying so. No model, GitHub or CLI call is made, and no run is stored or billed.
- **Bounded.** Request bodies are capped at 16 KiB, replay requests are limited per client, and errors carry no internals.

Setup for the owner (database roles, env vars, checks): [docs/publish-demo.md](docs/publish-demo.md). Design: ADR-056 and ADR-057 in [docs/decisions.md](docs/decisions.md).

## Trade-offs and what I would do next

- Production uses the Messages loop because the Agent SDK could not be proven live without API credit (ADR-027). Funding a key allows switching.
- No per-IP rate limit on live runs: the global daily budget is the abuse cap (ADR-030). The public demo makes no model calls and limits replay requests per client (ADR-057).
- Unfiltered precision on the held-out set is about 50%, and the review engines do not apply the confidence filter that raises it, so this is a reviewer to assist a human, not to replace one.
- The evals measure one `claude-cli` call per PR. The multi-turn `messages` and `agent-sdk` engines have no measured quality, because no API credit exists.
- Next: measure the tool-loop engines, apply the confidence filter in them once measured, replace the synthetic sample with a captured run, have a human audit a sample of the labels, label the known unlabelled defects, and run 3-trial evals.

## Pull request history

The written trail of every merged pull request is in [docs/pr-history.md](docs/pr-history.md).

## Author

**Juan Escobar**

- Portfolio: https://juanescobar.vercel.app
- GitHub: https://github.com/juanescobarSV
- LinkedIn: https://www.linkedin.com/in/juanescobarsv/
- Other projects (all public):
  - https://github.com/juanescobarsv/agent-orchestrator
  - [churn-radar](https://github.com/juanescobarsv/churn-radar): churn risk scoring and plain-language questions over synthetic data, with hybrid retrieval, reranking and cited answers.
  - https://github.com/juanescobarsv/field-copilot-mobile
  - https://github.com/juanescobarsv/mcp-gateway
  - [teamboard-saas](https://github.com/juanescobarsv/teamboard-saas): a multi-tenant team board with roles, realtime sync, billing limits, webhooks and validated AI task drafts.
  - https://github.com/juanescobarsv/storefront-fake-checkout
  - https://github.com/juanescobarsv/validated-todo-list
  - https://github.com/juanescobarsv/rick-and-morty-registry
  - https://github.com/juanescobarsv/kanban-graphql-board
