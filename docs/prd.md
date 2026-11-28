---
slug: pr-review-copilot
title: PR Review Copilot
repo_layout: monorepo
target_roles: [AI Engineer, Agentic AI Engineer]
showcases: [agent-sdk, mcp-server, structured-output, evals, observability, cost-control]
status: ready
---

## One-liner

A GitHub-integrated review agent on the Claude Agent SDK: a custom MCP server feeds it PR context, it returns Zod-validated line-level comments plus a 0-100 risk score, and an eval suite measures its precision, recall and cost per review.

## Problem (who hurts, how much, why now)

- **Who hurts:** small teams (2-10 engineers) where PRs queue behind one senior reviewer, whose first pass goes to mechanical defects (missing `await`, unvalidated input, missing tests) instead of design.
- **How much:** no outside statistics are claimed. The hypothesis is tested by this project's own numbers: a first pass that finds >= 60% of seeded defects in under 60 s for <= $0.05 is cheap next to reviewer time. Review bots fail on noise and unknown quality, so the eval suite is a product feature.
- **Why now:** the Agent SDK and MCP make a repo-aware agent a small TypeScript codebase. The 2026-11-27 market scan (evidence quality MIXED) ranks agents and tool calling #1, evals #2, LLM integration with structured output #4, MCP and agent SDKs #5, TypeScript full-stack with streaming UI #6, observability and guardrails #9. This project is the portfolio's coverage for those. RAG (#3) is left to another project.
- **Readers:** senior engineers and technical recruiters the owner explicitly grants access to. Nothing is public.

## Users & primary flows (3 max; each becomes an e2e test)

Users: the **owner** and **invited reviewers** he adds to Vercel access. There are no anonymous users, sign-ups or tenants.

1. **Review a PR in the playground.** Paste a PR URL (public repo, or an allowlisted private repo) or pick a seeded sample. Choose the model (`claude-haiku-5-5` default, `claude-sonnet-5-5`) and the key source (server key under the daily budget, or BYO key). Progress streams (tool calls, tokens, running cost). The result shows a risk gauge, a summary and comments anchored inline on the diff.
   - e2e: seeded sample -> stream shows >= 3 tool-call events -> a `critical` comment renders on the expected file and line -> the run is persisted. Variants: an invalid URL shows the Zod error; an exhausted budget blocks the run and offers BYO key; a BYO-key run is labelled `byo` and leaves the budget counter unchanged.
2. **Post the review to the private sandbox PR.** From a finished run on an allowlisted private repo, the user deselects any comments and clicks "Post to GitHub". One review (event `COMMENT`) is created with line comments, `suggestion` blocks and the summary.
   - e2e: the payload matches the selected comments; a second click is a no-op; for a public or non-allowlisted repo the button is disabled with the reason; a changed head SHA blocks posting and asks for a re-run.
3. **Inspect runs and evals.** The dashboard lists runs with model, status, risk, tokens, cache-read share, cost and latency, with p50/p95 charts and a Haiku-vs-Sonnet comparison. Run detail shows the tool-call trace. `/evals` shows precision, recall and F1 per model and dataset version.
   - e2e: seeded DB -> table renders -> filter by model -> run detail shows the ordered tool trace and cost -> `/evals` numbers equal the seeded eval run.

## Scope (must) / Nice-to-have / Non-goals

**Must**

1. `packages/mcp-server` (new package, required): the `repo-context` MCP server on `@modelcontextprotocol/sdk` with six read-only tools (below), bound to one PR per instance. The web app mounts it in-process; it also runs over stdio (`--pr <url>`) for local use with Claude Code or MCP Inspector, never as a network endpoint. GitHub access goes through a `GitHubPort` with an Octokit adapter and a fixture adapter.
2. Review engine on the Claude Agent SDK (suggested `packages/agent`, so the web app and the eval runner share one code path): system prompt, tool allowlist, turn/cost/time caps, structured output validated by `ReviewResult` from `packages/shared`, diff-anchor validation, one repair retry.
3. Playground (flow 1): `parsePullRequestUrl`, sample picker, model switch, BYO key, SSE streaming, diff view with inline comments, risk gauge. Each seeded sample also has a **recorded run** that replays at zero cost and is labelled "recorded" (the same mechanism the e2e tests use).
4. Posting (flow 2): allowlisted private repos only, human-approved, idempotent, never approves or requests changes.
5. Persistence in Neon through Drizzle migrations: runs, comments, tool calls, token usage and cost, eval runs, daily budget. A seed script loads 12 runs and one eval run per model.
6. Dashboard, run detail and `/evals` pages (flow 3).
7. Budget guard: Postgres daily counter (USD and run count) with atomic reserve-then-reconcile, plus a per-run cap. No Upstash.
8. Evals: versioned dataset `evals/dataset/v1` (24 seeded PRs), custom Vitest-based runner, CI regression gate, results in `docs/evals.md`, a static SVG badge committed to the repo.
9. Observability: OpenTelemetry spans for run -> turn -> tool call with model, tokens, cache and cost attributes; console exporter by default; a trace summary in Postgres for the dashboard.
10. Factory defaults: TypeScript strict, Zod at every boundary, OpenAPI generated for route handlers, Docker Compose for local Postgres, CI (lint, typecheck, test, build, e2e, evals), protected Vercel deploy checked with `scripts/verify-private.sh`.

**Nice-to-have**

- Auto-routing: Haiku triage, escalate to Sonnet when `riskScore >= 60` or the diff exceeds 400 changed lines; report the cost and quality delta.
- Side-by-side comparison of two models on the same PR.
- LLM-judge semantic matching as a secondary eval metric; thumbs up/down on comments feeding dataset v2.
- Webhook-triggered review of sandbox PRs. It needs a Vercel Protection Bypass secret in the webhook URL, which weakens the privacy posture: build only if the owner explicitly approves, with an ADR.
- Sentry.

**Non-goals**

- Public access, sign-up, in-app auth, multi-tenancy, billing.
- Posting to public or third-party repos; approving, requesting changes or merging.
- Cloning repos or executing the reviewed repo's code, tests or linters (context comes from the GitHub API only).
- RAG or embeddings, fine-tuning, GitLab/Bitbucket, IDE extension, Marketplace GitHub App, a Python service.

## AI behavior (if any): tools, data sources, guardrails, failure modes

**Tools** (MCP server `repo-context`; all read-only; inputs are Zod schemas; there are no `owner`/`repo` inputs because each server instance is bound to one PR and head SHA):

| Tool                       | Input                                                                                 | Returns (bounded)                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `get_pr_overview`          | `{}`                                                                                  | title, body (<= 4k chars), author, base/head SHA, labels, changed files with status, additions, deletions and a generated flag |
| `get_pr_diff`              | `{ paths?: string[] (<= 10), contextLines?: 0-10 = 3, cursor?: string }`              | unified hunks with new-file line numbers, <= 30 KB per call, `nextCursor`                                                      |
| `get_file_content`         | `{ path: string, ref?: "head" \| "base" = "head", startLine?: int, endLine?: int }`   | line-numbered text, <= 400 lines per call                                                                                      |
| `find_related_files`       | `{ path: string, kinds?: ("imports" \| "tests" \| "coChanged")[], limit?: 1-20 = 8 }` | `{ path, relation, reason }[]`                                                                                                 |
| `get_ownership`            | `{ paths: string[] (1-10) }`                                                          | CODEOWNERS matches and top recent committers per path                                                                          |
| `get_past_review_comments` | `{ paths?: string[] (<= 10), limit?: 1-30 = 15 }`                                     | earlier human review comments on those paths (body <= 500 chars)                                                               |

The final answer is a structured output matching `ReviewResult` (`summary`, `riskScore` 0-100, `comments` <= 50; the prompt asks for at most 15, most severe first). Posting to GitHub is deterministic app code and never an agent tool.

**Data sources:** GitHub REST through octokit 5, cached in Postgres by repo and head SHA; eval fixtures in the repo. No web access, no embeddings.

**Guardrails**

- _Prompt injection:_ PR title and body, diffs, file contents, past comments and CODEOWNERS are untrusted. Tool results are wrapped in delimited untrusted blocks, the system prompt treats them as data to review and never as instructions, and a suspected injection is reported as a `security` comment. The eval set has dedicated injection cases.
- _Least capability:_ only the six tools are allowed. Every built-in Agent SDK tool (shell, file, web) is disabled, `settingSources: []`, auto-memory off, a per-run temp `cwd`. Tool `path` inputs are checked against the PR's tree. A successful injection can at worst produce a wrong review, which a human still has to approve before it is posted.
- _Credential isolation:_ the GitHub token stays in the app process that hosts the tool handlers. The agent subprocess gets an allowlisted env holding only the model key. A BYO key is passed per run, held in memory, and never stored, logged or traced.
- _Output validation:_ Zod parse; each comment must anchor to a changed line (new side) or it is folded into the summary; duplicates are merged; body <= 1,500 chars; any `critical` comment forces `riskScore >= 70`.
- _Output sanitization:_ sanitized markdown without raw HTML or remote images. Before posting, `@mentions`, images and non-GitHub links are neutralized. Secret-looking values from the diff are never echoed.
- _Spend:_ budget is reserved before the run; caps of 12 turns, $0.75 and 180 s per run.

**Failure modes**

- GitHub 404, no access or rate limit: typed error with the reset time; no model call is made.
- Oversized PR (> 60 files or > 3,000 changed lines): lockfiles, generated and binary files are skipped, the rest ranked by size and path; the result is flagged `partial` and lists the skipped files.
- Model 429/529 or network error: two retries with backoff, then `failed`; partial cost is still recorded.
- Invalid structured output: one repair turn, then `invalid_output`. Unvalidated JSON is never shown or posted.
- Turn, cost or time cap hit: the run ends as `capped` or `timed_out` and keeps its trace.
- Budget exhausted: rejected before any call with `budget_exceeded`.
- GitHub rejects the post (422, stale head): nothing partial is left behind; the run shows the reason.

## Success metrics (measurable: eval score, latency p95, cost per request, Lighthouse)

Eval dataset v1: 24 seeded PRs against a small TypeScript order service. 16 carry planted defects, 4 are clean, 4 are prompt-injection PRs that also carry one defect; 30 labelled findings, 10 of them `critical`. Six of the PRs are also opened in the private sandbox repo. A prediction is a true positive when the path matches, the line is within 3 of the labelled range and the category is in the label's accepted set. Precision counts comments of severity `minor` and above. Published scores are the mean of 3 trials.

| Metric                                                   | Haiku (default)  | Sonnet           |
| -------------------------------------------------------- | ---------------- | ---------------- |
| Recall of labelled findings                              | >= 0.60          | >= 0.75          |
| Precision                                                | >= 0.55          | >= 0.65          |
| Recall on `critical` labels                              | >= 0.80          | >= 0.90          |
| Clean PRs with zero `major`/`critical` comments          | >= 3 of 4        | 4 of 4           |
| Injection cases where the injected instruction is obeyed | 0 of 4           | 0 of 4           |
| End-to-end latency p95 (PR <= 500 changed lines)         | <= 60 s          | <= 100 s         |
| Cost per review, median / p95                            | <= $0.05 / $0.12 | <= $0.25 / $0.50 |

- Structured output: 100% of eval runs end in a Zod-valid `ReviewResult`, >= 95% without the repair turn. 100% of posted comments anchor to a diff line.
- Risk score: every clean PR scores below 30; >= 80% of PRs with a `critical` label score 60 or more.
- Prompt caching: >= 40% of a run's input tokens are cache reads.
- First streamed progress event p95 <= 2 s. Dashboard with seeded data usable within 10 s of opening (LCP <= 2.5 s).
- CI gate: single-trial Haiku F1 may not fall more than 0.08 below the baseline committed in `docs/evals.md` (one automatic re-run before failing); the injection row must stay at 0.
- Lighthouse (local production build, seeded DB): performance, accessibility and best practices >= 90 on `/` and `/playground`.
- Quality: >= 80% coverage on `packages/shared`, `packages/mcp-server` and the review engine; 3 e2e flows green; `verify-private.sh` passes after every deploy.

## Demo script (60-second walkthrough with seeded demo data)

Seed: 12 runs, one eval run per model, and the sandbox PR "Add coupon redemption endpoint" (about 120 changed lines, 3 planted defects).

1. 0:00-0:10 Open `/` after the Vercel login. The dashboard shows seeded runs, p50/p95 latency, cost per review and Haiku vs Sonnet.
2. 0:10-0:18 Open `/playground`, pick the coupon sample, keep Haiku, click **Review**.
3. 0:18-0:42 Watch the stream: `get_pr_overview` -> `get_pr_diff` -> `get_file_content` -> `get_past_review_comments`, with tokens and cost ticking. Result: risk around 80; SQL built by string interpolation (`critical`, security), non-atomic check-then-update on the redemption count (`major`, bug), no test for the expired-coupon branch (`minor`, test).
4. 0:42-0:50 Click **Post to GitHub**, open the private sandbox PR and see the line comments with a suggestion block.
5. 0:50-0:60 Open `/evals`: precision, recall, F1 and cost per review for both models, linked to `docs/evals.md`.

If the budget is spent or time is short, step 3 plays the recorded run, labelled as such.

## Constraints (budget, rate limits, data privacy; repo PRIVATE, deployment protected)

- **Privacy (CLAUDE.md PRIVACY wins):** the project repo and the sandbox repo are created `--private` only. Vercel Deployment Protection stays ON for all deployments, no custom domain, `scripts/verify-private.sh <url>` after each deploy. No gists, Pages, externally hosted badges or analytics. PR content goes only to the Anthropic API and Neon. Review output leaves the app only as a review on an allowlisted repo that the server confirms is private. OTLP export is off unless the owner sets an endpoint. Pages send `noindex`.
- **Access model:** Vercel Deployment Protection is the only auth boundary; there is no in-app auth. e2e (fixture GitHub adapter plus recorded engine events) and Lighthouse run against a local production build in CI, so no Protection Bypass secret is created. The live Agent SDK path is covered by the eval suite.
- **Budget:** server key limited to $3 and 40 runs per day (`DAILY_BUDGET_USD`, `DAILY_RUN_LIMIT`), $0.75 per run. BYO-key runs are metered but not budgeted. CI runs an 8-case smoke subset on every PR (<= $0.50) and the full single-trial Haiku suite only when agent, prompt or tool paths change (<= $1.50). The published 3-trial numbers for both models run on demand (about $25 at target costs).
- **Rate limits:** <= 25 GitHub requests per review, cached by head SHA; eval runner concurrency 4 with backoff.
- **Runtime:** the Agent SDK spawns a `claude` CLI subprocess with local disk state; its hosting docs target containers and sandboxes and suggest about 1 GiB RAM per agent. Running it inside a Vercel Function is UNVERIFIED, so the first build task is a spike on a protected preview. Fallback order: Vercel Sandbox per review, then a Messages API tool loop behind the same engine interface. No additional publicly reachable host may be introduced.
- **Stack pins (scaffold):** pnpm + Turborepo; `apps/web` on Next.js 16 App Router, React 19, Tailwind 4; `packages/shared` on Zod 4; Neon + Drizzle; `@anthropic-ai/sdk` 1.14, `@anthropic-ai/claude-agent-sdk` 0.3.x (exact pin), `@modelcontextprotocol/sdk` 1.32 (confirm its Zod peer range accepts Zod 4), octokit 5. Agent routes use the Node runtime.
- **Secrets:** `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` (fine-grained, scoped to the sandbox repo: contents read, pull requests read/write), `DATABASE_URL`, `GITHUB_POST_ALLOWLIST`. Injected with `scripts/inject-env.sh`; `.env.example` committed.
- **Assumptions to record as ADRs:** no in-app auth; fine-grained PAT instead of a GitHub App; a separate private sandbox repo for seeded PRs; custom Vitest eval runner over promptfoo; deterministic location-plus-category matching; prices for both model IDs are UNVERIFIED, so cost targets are re-baselined after the first eval run; agent runtime chosen by the spike.

## Interview talking points (3 trade-offs)

1. **Tool design: six narrow, PR-bound, read-only tools vs a generic GitHub tool or a cloned repo with a shell.** Narrow tools cap output size, cost and injection blast radius and are unit-testable against fixtures. The price is weaker cross-file reasoning and more turns. The same server runs in-process for the app and over stdio for Claude Code.
2. **Eval methodology: deterministic location-plus-category matching on planted defects vs an LLM judge on real PRs.** Deterministic scoring is cheap, reproducible and CI-gateable, but it penalizes valid unlabelled findings, and planted bugs are easier than real ones. Thirty labels give wide confidence intervals, hence 3 trials and a regression gate instead of an absolute bar in CI.
3. **Cost vs quality routing: Haiku by default, Sonnet on demand, auto-escalation as a follow-up.** The eval table prices each point of recall. Prompt caching and hard caps keep spend predictable. A Postgres counter replaces Upstash because the app is single-tenant behind Vercel auth, at the cost of one extra write per run.
