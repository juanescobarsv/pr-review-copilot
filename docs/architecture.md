# Architecture: PR Review Copilot

Scope comes from `docs/prd.md`, decisions from `docs/decisions.md` (ADR-014 to ADR-026 were written with this document) and tasks from `docs/plan.md`. The project repo and the demo are now public (read-only demo); the sandbox repo stays private. The sections below describe the original protected design.

## 1. System at a glance

One Next.js 16 app (originally behind Vercel Deployment Protection, now a public read-only demo) is the only reachable host. A review is a single `POST /api/runs` request that streams Server-Sent Events while a `ReviewEngine` drives the model through six read-only MCP tools bound to one pull request. Output is Zod-validated, persisted in Neon, and can be posted to an allowlisted private repo by an explicit human action. The same engine interface serves the web app, the e2e suite (recorded events) and the eval runner.

## 2. Components

- `apps/web` (Next.js 16 App Router, React 19, Tailwind 4): pages `/` (dashboard), `/playground`, `/runs/[id]`, `/evals`; route handlers `POST /api/runs` (SSE) and `POST /api/runs/[id]/post`; server modules for the run pipeline, budget guard, run store, posting, GitHub port factory, samples and telemetry; Drizzle schema and migrations.
- `packages/shared` (`@prc/shared`): Zod contracts and pure helpers used by every other package: `ReviewResult`, `RunEvent`, API DTOs, `GitHubReadPort` and `GitHubWritePort`, the `ReviewEngine` interface, the diff index, the model price table and the eval contracts.
- `packages/mcp-server` (`@prc/mcp-server`): the `repo-context` MCP server on `@modelcontextprotocol/sdk` with six read-only tools, one PR per instance. Engines mount it in-process; `stdio.ts` serves the same server over stdio (`--pr <url>`) for Claude Code or MCP Inspector and never opens a network listener. Subpath `./github` holds the Octokit read adapter, the fixture adapter and the cache decorator.
- `packages/agent` (`@prc/agent`): `createEngine(kind)` and the engines `agent-sdk` (Claude Agent SDK), `messages` (fallback Messages API tool loop), `replay` (recorded events) and `claude-cli` (local and eval only: pre-fetches the overview and diff through the same MCP tools, then makes one tool-less `claude -p` call on the Claude Code subscription; ADR-050). Subpath `./core` holds what both live engines share: system prompt, `validateReview`, repair prompt, secret redaction.
- `packages/evals` (`@prc/evals`): Vitest-based runner, deterministic scoring, dataset validator, regression gate, badge and `docs/evals.md` publisher.
- `evals/dataset/v1`: `base/` (a small TypeScript order service) plus `cases/<id>/` (head overlay and `case.json` with labels): 24 PRs, 30 labelled findings. `evals/results/` holds committed result JSON, which also seeds `/evals`.

```mermaid
flowchart LR
  user["Owner and invited reviewers"]
  subgraph vercel["Vercel project (public read-only demo)"]
    subgraph web["apps/web"]
      pages["Pages: dashboard, playground, run detail, evals"]
      runapi["POST /api/runs (SSE)"]
      postapi["POST /api/runs/:id/post"]
      pipeline["Run pipeline: budget guard, run store, spans"]
      posting["Posting module: GitHubWritePort, COMMENT only"]
    end
    subgraph agent["packages/agent"]
      engine["ReviewEngine: agent-sdk, messages, replay, claude-cli"]
      core["core: prompt, validateReview, repair, redaction"]
    end
    subgraph mcp["packages/mcp-server"]
      server["repo-context MCP server: 6 read-only tools"]
      port["GitHubReadPort: Octokit, fixture, cache"]
    end
    cli["claude CLI subprocess (agent-sdk and claude-cli engines)"]
  end
  neon[("Neon Postgres")]
  anthropic["Anthropic API"]
  github["GitHub REST API"]
  evals["packages/evals and evals/dataset/v1"]

  user --> pages
  user --> runapi
  user --> postapi
  pages --> neon
  runapi --> pipeline
  pipeline --> neon
  pipeline --> engine
  engine --> core
  engine --> server
  engine -. "control channel, env allowlist" .-> cli
  cli --> anthropic
  engine --> anthropic
  server --> port
  port --> github
  port --> neon
  postapi --> posting
  posting --> github
  posting --> neon
  evals --> engine
```

## 3. Review run data flow

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant R as Run route and pipeline
  participant G as Budget guard
  participant D as Postgres
  participant H as GitHubReadPort
  participant E as ReviewEngine
  participant M as repo-context MCP
  participant A as Anthropic API
  B->>R: POST /api/runs (prUrl or sampleId, model, keySource)
  R->>R: Zod parse, parsePullRequestUrl
  R->>D: createRun, insert review_runs (running)
  R->>G: reserve(runId) per-run cap (server key only)
  G->>D: atomic conditional upsert on daily_budget
  alt budget exhausted
    R->>D: finalise running row
    R-->>B: 429 budget_exceeded, offer BYO key
  else reserved
    R-->>B: SSE run.started
    R->>H: getPullRequest, listChangedFiles (cached by head SHA)
    R-->>B: SSE pr.loaded
    R->>E: run(input, deps)
    loop up to 12 turns, $0.75, 170 s
      E->>A: model turn (prompt cache on)
      A-->>E: tool_use
      E->>M: call tool
      M->>H: read-only GitHub call
      M-->>E: bounded result in untrusted block
      E-->>R: tool.started, tool.finished, usage
      R-->>B: SSE events
    end
    E->>E: validateReview, one repair turn if needed
    E-->>R: result, run.finished
    R->>D: persist run, comments, tool_calls
    R-->>B: SSE result, run.finished
    R->>G: reconcile actual cost
    G->>D: release reservation, add spend
  end
```

1. Input is parsed with `ReviewRunRequest`. A PR URL must pass `parsePullRequestUrl` (github.com only), so the server never fetches an arbitrary URL.
2. Only live server-key runs reserve budget. BYO-key and recorded runs skip the guard. A rejected run makes no GitHub or model call.
3. `run.started` is sent before any GitHub or model call (first-event target <= 2 s).
4. Pre-flight GitHub errors (404, no access, rate limit with its reset time) end the run as `failed` with no model call and release the reservation. Oversized PRs (> 60 files or > 3,000 changed lines) are trimmed by `selectReviewableFiles` (when no file fits the line limit, the largest is kept); the result is flagged `partial` and lists `skippedFiles`.
5. Limits are 12 turns, $0.75 and 170 s per run (the function limit is 180 s, which leaves time to persist and reconcile), ending as `capped` or `timed_out` with the trace kept. Invalid output gets one repair turn, then `invalid_output`. Model 429/529 and network errors are retried twice, then `failed` with the partial cost recorded.
6. The run is persisted before the terminal event is forwarded. If the client disconnects, the engine is aborted, the run is stored as `cancelled`, and persistence plus reconcile finish inside `after()`. A model request that was cut off is booked at an estimate and keeps its run slot (ADR-058).
7. Recorded mode uses the `replay` engine, is stored with `source = recorded` and costs nothing. With `REVIEW_ENGINE=replay` (e2e, `pnpm demo` and the example env file; rejected in production) live requests take the full pipeline with recorded events and recorded cost.

Posting (`POST /api/runs/[id]/post`) is deterministic app code, never an agent tool: check eligibility (allowlisted repo, confirmed private at post time, run `succeeded`, head SHA unchanged), claim `posted_reviews` by primary key, build one review with `event: "COMMENT"` from the selected comments, look up the hidden run marker to avoid duplicates (a review found this way keeps its original selection), create the review, store the result. A 422 or stale head leaves nothing on GitHub.

## 4. The `ReviewEngine` seam

```ts
export interface ReviewEngine {
  readonly kind: EngineKind; // "agent-sdk" | "messages" | "replay" | "claude-cli"
  run(input: ReviewEngineInput, deps: ReviewEngineDeps): AsyncIterable<RunEvent>;
}

export interface ReviewEngineInput {
  runId: string;
  pr: PullRequestRef;
  headSha: string;
  model: ModelId;
  apiKey: Secret; // server or BYO key, in memory only; ignored by replay
  limits: RunLimits; // defaults: 12 turns, 0.75 USD, 180_000 ms
  signal: AbortSignal;
}

export interface ReviewEngineDeps {
  github: GitHubReadPort; // host-side adapter; the GitHub token never leaves this process
}
```

- `RunEvent` is a Zod discriminated union. The pipeline emits `run.started` and `pr.loaded`; engines emit `status`, `tool.started`, `tool.finished`, `usage` (per-request tokens plus cumulative totals and cost), `result` and `run.finished`. Every event carries `t` (ms since run start).
- Engine contract, enforced by the shared `engineContract` test kit: `run` never throws; exactly one terminal `run.finished`; every `tool.started` has a `tool.finished` with the same `seq`; cumulative usage never decreases; a `result` event only carries output that passed `validateReview`; an abort ends the stream within 2 s.
- Consumers: the web pipeline wraps the stream with decorators (`withRunSpans`, run recorder, `toSseStream`); the eval runner reads it directly with the fixture adapter; e2e and the "recorded" demo use `replay`, whose recordings are plain `RunEvent[]` JSON.
- Both live engines build the same MCP server with `createRepoContextServer({ github, pr, headSha })`. `agent-sdk` passes it to `query()` as an in-process server (`{ type: "sdk", name: "repo-context", instance }`); `messages` talks to it through an in-memory MCP client. Tool definitions therefore exist once.
- `validateReview`: Zod parse with `ReviewResult`; comments whose line is not on the new side of a diff hunk are folded into the summary; repeats merged (same path, category and title, overlapping lines); bodies capped at 1,500 chars; any `critical` forces `riskScore >= 70`; secret-looking values redacted.
- Cost is computed by `computeCostUsd` in `@prc/shared` from per-request usage (ADR-023); the cost the SDK reports is stored beside it for drift checks.

## 5. Trust boundaries

- **Untrusted PR content.** Title, body, diffs, file contents, past comments and CODEOWNERS enter only through `GitHubReadPort` and reach the model only as tool results wrapped in a block delimited by a per-run random nonce. The system prompt treats those blocks as data and asks for a `security` comment when it sees an injection attempt. Tool `path` inputs are checked against the PR tree. Model output is never shown or posted before `validateReview`; UI markdown renders without raw HTML, remote images or non-GitHub links; posting additionally neutralizes mentions.
- **Least capability.** The agent gets the six `repo-context` tools and nothing else: `tools: []`, `settingSources: []`, `strictMcpConfig`, no session persistence, auto-memory off, a per-run temp `cwd`. A successful injection can at worst produce a wrong review that a human still has to approve.
- **GitHub token isolation.** The token lives in the Next.js server process: in the Octokit read adapter behind the tool handlers and in the posting module. The Agent SDK `env` option replaces the subprocess environment, so the subprocess gets an explicit allowlist (model key, `PATH`, temp `HOME` and config dir). The read adapter rejects any non-GET request. `GitHubWritePort` is constructed only in the posting module and its type admits only `event: "COMMENT"`.
- **BYO key.** Sent in the request body, wrapped in `Secret` (redacted in `JSON.stringify`, `String()` and `inspect`), handed to the engine for that run, and never written to Postgres, logs, events or spans. Runs are stored with `key_source = byo` only.
- **Network surface.** There is no in-app auth (ADR-009); the public demo is read-only (`PUBLIC_DEMO=1`); route handlers still validate every input. Outbound calls go to the Anthropic API, the GitHub API and Neon only. OTLP export is off unless the owner sets an endpoint. Every response carries `X-Robots-Tag: noindex, nofollow` unless `PUBLIC_DEMO=1`: the public demo is indexable. A local instance answers only to a loopback host name (ADR-059). The stdio MCP server is local only.
- **Write path to GitHub.** Only to repos in `GITHUB_POST_ALLOWLIST` that the server confirms are private at post time, only as one `COMMENT` review, only after an explicit click.

## 6. Data model (Neon Postgres, Drizzle migrations)

- `review_runs`: `id`; PR identity (`pr_url`, `owner`, `repo`, `pr_number`, `head_sha`, `base_sha`, `repo_private`); `source` (`live`, `recorded`, `seed`); `engine`; `model`; `key_source` (`server`, `byo`); `status` (`running`, `succeeded`, `failed`, `capped`, `timed_out`, `invalid_output`, `cancelled`); `partial`, `skipped_files`; `risk_score`, `summary`, `result` (validated `ReviewResult`), `repaired`; `turns`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `cost_usd`, `sdk_cost_usd`; `reserved_usd`, `budget_day`; `latency_ms`, `first_event_ms`; `error_code`, `error_message`; `trace_id`, `prompt_version`; `created_at`, `finished_at`. Indexes on `created_at` and (`model`, `created_at`).
- `review_comments`: `run_id` (FK, cascade), `idx`, `path`, `line`, `end_line`, `severity`, `category`, `title`, `body`, `suggestion`; unique (`run_id`, `idx`).
- `tool_calls`: `run_id` (FK), `seq`, `turn`, `tool`, `input`, `ok`, `error_code`, `duration_ms`, `output_bytes`, `truncated`, `started_at`; unique (`run_id`, `seq`). Tool output text is not stored. Together with `review_runs` this is the trace summary the dashboard reads.
- `daily_budget`: `day` (PK, UTC), `spent_usd`, `reserved_usd`, `runs`.
- `posted_reviews`: `run_id` (PK and FK), `status` (`pending`, `posted`, `failed`), `head_sha`, `comment_idxs`, `payload`, `github_review_id`, `html_url`, `error`, `attempts`, timestamps.
- `github_cache`: PK (`owner`, `repo`, `head_sha`, `key`), `value`, `fetched_at`.
- `demo_rate_limit`: `key` (keyed hash of the client network, ADR-060), `window_start`, `count`. Used only by the public demo.
- `eval_runs`: `id`, `dataset_version`, `model`, `engine`, `prompt_version`, `trials`, `synthetic`, `git_sha`, headline columns (`precision`, `recall`, `f1`, `critical_recall`, `cost_median_usd`, `latency_p95_ms`), `summary` (validated `EvalRunSummary` with per-case results), `created_at`.

The driver is chosen by host: `neon-http` on Neon, `node-postgres` for Docker Compose and CI (ADR-017). `neon-http` has no interactive transactions, so budget reserve, stale-reservation sweep and the post claim are each one atomic SQL statement.

## 7. Runtime and configuration

- **Agent runtime (decided by T01, ADR-010, ADR-015): outcome C for production.** The Messages API tool loop (`messages` engine) serves production: `REVIEW_ENGINE=messages` on Vercel. The Agent SDK engine (0.3.332, bundling Claude Code 2.1.332 as a per-platform binary) stays the eval, CI and local engine. Reason: the spike could not complete a live model turn (the demo key's account returned "Credit balance is too low"), so the outcome A criteria "one tool call and schema-valid output, 2 cold and 3 warm" are unproven, and the plan's deadline rule says undecided means C. The infrastructure half of A is promising (below); if the key is funded, a re-run of about $0.10 can upgrade production to `REVIEW_ENGINE=agent-sdk` without changing the interface.
- **T01 measurements** (protected preview, linux-x64, Node 26, owner-authenticated `vercel curl`; local = macOS arm64 production build):

  | Measure                                          | Local build                       | Vercel preview                                                   |
  | ------------------------------------------------ | --------------------------------- | ---------------------------------------------------------------- |
  | Deploy with SDK and Linux binary in the function | n/a                               | succeeds (binary 384 MB unpacked, mode 755)                      |
  | Binary found by default resolution               | yes                               | no (pnpm symlink not traced): needs `pathToClaudeCodeExecutable` |
  | Spawn to first SDK message                       | 3958 ms (includes API round trip) | 1067 ms cold, 1 invocation                                       |
  | Total request                                    | 6341 ms                           | 1423 ms                                                          |
  | Peak memory                                      | 138 MB (Node only)                | 361 MB cgroup peak, 316 MB sampled RSS of all processes          |
  | Turns, SDK cost                                  | 1, $0                             | 1, $0                                                            |
  | Tool called, schema-valid output                 | no (credit error)                 | no (credit error)                                                |
  | Writes only under `/tmp`                         | yes (temp dirs)                   | yes (`/tmp/spike-*`, config dir `/tmp`)                          |
  | Warm invocations                                 | not run                           | not run (further live calls were not authorized)                 |

  `verify-private.sh` passed on every preview (redirect to Vercel login); no bypass secret or shareable link was created; the four preview deployments were deleted. Actual spend: $0.00. Models `claude-haiku-5-5` and `claude-sonnet-5-5` were NOT confirmed by a live call; ADR-023 keeps both ID strings as assumptions until a funded key runs one minimal call each.

- **Settings if the Agent SDK is later used in a function** (found by the spike): in `next.config.ts` set `serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"]` and `outputFileTracingIncludes` for the agent route with `./node_modules/@anthropic-ai/claude-agent-sdk/**/*` and `../../node_modules/.pnpm/@anthropic-ai+claude-agent-sdk-linux-x64@*/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/**/*`; at runtime locate that `claude` binary and pass it as `pathToClaudeCodeExecutable` (the SDK's own lookup fails inside the traced bundle). Route code needs `/*turbopackIgnore: true*/` on dynamic `fs` calls to avoid whole-project tracing. Use a temp `cwd`, `HOME` and `CLAUDE_CONFIG_DIR` under `/tmp` and an explicit `env` allowlist. Vercel settings for the `messages` engine: Node.js runtime (default), `maxDuration` 180 s, default function memory.
- **Fallbacks behind the same interface:** Vercel Sandbox per review (B) was not tested and stays unplanned. `REVIEW_ENGINE` selects the engine per environment (`agent-sdk` for local, CI and evals; `messages` for Vercel). T20 (fallback runtime) is therefore required: implement `engines/messages.ts` as a full tool loop over the same MCP tool handlers and `ReviewResult` validation, and T27 measures published eval numbers on the `messages` engine as well as on the Agent SDK engine.
- **Next.js 16.** Read `apps/web/AGENTS.md` and the guides in `apps/web/node_modules/next/dist/docs/` before writing Next code. Checked there for this design: `cacheComponents: true` is on, so route segment configs `runtime`, `dynamic`, `revalidate` and `fetchCache` must not be exported (Node.js is the only runtime, which is what agent routes need); uncached database reads in Server Components sit under `<Suspense>`; `use cache` cannot be placed directly in a route handler body; `params` and `searchParams` are Promises; `LayoutProps` and `PageProps` need `next typegen` (already in `pnpm typecheck`); OpenTelemetry starts from `src/instrumentation.ts`; post-response work uses `after()` from `next/server`.
- **Environment** (validated in `apps/web/src/lib/env.ts`): `DATABASE_URL`; `ANTHROPIC_API_KEY_DEMO` (passed to the engine as the model key); `DAILY_BUDGET_USD` (3); `DAILY_RUN_LIMIT` (40); `PER_RUN_CAP_USD` (0.75); `REVIEW_ENGINE` (`agent-sdk`, `messages`, `replay` or `claude-cli`; when unset, `messages` on Vercel production and `agent-sdk` elsewhere); `GITHUB_ADAPTER` (`octokit` default, `fixture`); `GITHUB_TOKEN` (optional); `GITHUB_POST_ALLOWLIST` (comma-separated `owner/repo`, empty by default); `OTEL_EXPORTER_OTLP_ENDPOINT` (optional); `PUBLIC_DEMO` (off by default, ADR-056); `DATABASE_URL_TEST` (tests only). `DEMO_RATELIMIT_DATABASE_URL` (public demo counters, optional) is read directly in `server/demo/rate-limit.ts`.
- **Without `GITHUB_TOKEN`** (current state, ADR-020): seeded samples run on the fixture adapter, public PRs are read unauthenticated (60 requests per hour, hence the head-SHA cache and the 50-request cap per review, ADR-031), and posting is disabled with a visible reason.
- **Observability.** `withRunSpans` turns `RunEvent`s into `review.run` > `review.turn` > `review.tool_call` spans with model, token, cache and cost attributes from an allowlist; the exporter is the console unless an OTLP endpoint is set (ADR-024).

## 8. Test seams

- GitHub: `FixtureGitHubAdapter` serves dataset cases from memory; patches are computed from the base and head trees, so labelled lines cannot drift. No test calls the GitHub API.
- Model: `replay` engine plus recordings for unit, integration and e2e tests; live engines are unit-tested with a faked `query()` or Anthropic client. Only the eval workflow calls the Anthropic API.
- Database: `withTestDb()` gives each suite its own database on local or CI Postgres; e2e uses a database and port derived from the worktree path so parallel worktrees do not collide.
- e2e (Playwright, local production build): flow 1 `playground.spec.ts`, flow 2 `posting.spec.ts`, flow 3 `inspect.spec.ts`, all with `REVIEW_ENGINE=replay` and `GITHUB_ADAPTER=fixture`; no Protection Bypass secret exists.
- Evals: deterministic location-plus-category matching on `evals/dataset/v1`; a replay harness check on every PR. With an API key secret, which is not set today, CI also runs the live smoke subset on every PR and the full Haiku suite on agent, tool, prompt or dataset changes, gated against `evals/baseline.json`.

## 9. Open risks

- The Agent SDK may not run in a Vercel Function; production would then use the Sandbox or the `messages` engine while the Agent SDK remains the eval and local engine (T01, T20).
- Unauthenticated GitHub reads allow roughly two uncached reviews of public PRs per hour until the token exists.
- Thirty labels give wide confidence intervals; the CI gate is a regression gate, not an absolute bar (PRD).
- Haiku 5.5 switches to higher prices above 100,000 prompt tokens per request; bounded tool outputs keep runs below that, and `computeCostUsd` prices each request by its own prompt length.
- The coupon recording, seed runs and fixture eval results are synthetic until T27 replaces them; the app labels them as synthetic (`apps/web/src/lib/run-labels.ts`, ADR-022).
