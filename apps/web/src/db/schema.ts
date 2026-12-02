import { sql } from "drizzle-orm";
import { EngineKind, KeySource, RunSource, RunStatus } from "@prc/shared";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/** Drizzle wants a non-empty tuple; a Zod enum guarantees at least one option. */
const opts = <T extends string>(e: { options: T[] }) => e.options as [T, ...T[]];
const usd = (name: string) => numeric(name, { precision: 10, scale: 6 });
const ts = (name: string) => timestamp(name, { withTimezone: true });

/** One agent review of one pull request (architecture section 6). */
export const reviewRuns = pgTable(
  "review_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    prUrl: text("pr_url").notNull(),
    owner: text("owner").notNull(),
    repo: text("repo").notNull(),
    prNumber: integer("pr_number").notNull(),
    headSha: text("head_sha"),
    baseSha: text("base_sha"),
    repoPrivate: boolean("repo_private"),
    source: text("source", { enum: opts(RunSource) })
      .notNull()
      .default("live"),
    engine: text("engine", { enum: opts(EngineKind) }).notNull(),
    model: text("model").notNull(),
    keySource: text("key_source", { enum: opts(KeySource) })
      .notNull()
      .default("server"),
    status: text("status", { enum: opts(RunStatus) })
      .notNull()
      .default("running"),
    partial: boolean("partial").notNull().default(false),
    skippedFiles: jsonb("skipped_files").$type<string[]>().notNull().default([]),
    /** Seeded sample or dataset case id, when the run is not a free-form PR. */
    sampleId: text("sample_id"),
    riskScore: integer("risk_score"),
    summary: text("summary"),
    /** Validated `ReviewResult`; never raw model JSON. */
    result: jsonb("result"),
    repaired: boolean("repaired").notNull().default(false),
    turns: integer("turns").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    costUsd: usd("cost_usd").notNull().default("0"),
    sdkCostUsd: usd("sdk_cost_usd"),
    reservedUsd: usd("reserved_usd").notNull().default("0"),
    budgetDay: date("budget_day"),
    latencyMs: integer("latency_ms"),
    firstEventMs: integer("first_event_ms"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    traceId: text("trace_id"),
    promptVersion: text("prompt_version"),
    createdAt: ts("created_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    index("review_runs_created_at_idx").on(t.createdAt),
    index("review_runs_model_created_at_idx").on(t.model, t.createdAt),
    // Stale-reservation sweep (ADR-018) only looks at running rows.
    index("review_runs_running_idx")
      .on(t.createdAt)
      .where(sql`${t.status} = 'running'`),
  ],
);

/** Line-level findings of a run, denormalised for the dashboard and posting. */
export const reviewComments = pgTable(
  "review_comments",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => reviewRuns.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    path: text("path").notNull(),
    line: integer("line").notNull(),
    endLine: integer("end_line"),
    severity: text("severity").notNull(),
    category: text("category").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    suggestion: text("suggestion"),
  },
  (t) => [unique("review_comments_run_idx_uq").on(t.runId, t.idx)],
);

/** Trace summary of tool calls. Tool output text is intentionally not stored. */
export const toolCalls = pgTable(
  "tool_calls",
  {
    runId: uuid("run_id")
      .notNull()
      .references(() => reviewRuns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    turn: integer("turn").notNull(),
    tool: text("tool").notNull(),
    input: jsonb("input").notNull().default({}),
    ok: boolean("ok").notNull(),
    errorCode: text("error_code"),
    durationMs: integer("duration_ms").notNull(),
    outputBytes: integer("output_bytes").notNull(),
    truncated: boolean("truncated").notNull().default(false),
    startedAt: ts("started_at").notNull().defaultNow(),
  },
  (t) => [unique("tool_calls_run_seq_uq").on(t.runId, t.seq)],
);

/** Daily spend counter (UTC day) used as the demo budget guard (ADR-005, ADR-018). */
export const dailyBudget = pgTable(
  "daily_budget",
  {
    day: date("day").primaryKey(),
    spentUsd: usd("spent_usd").notNull().default("0"),
    reservedUsd: usd("reserved_usd").notNull().default("0"),
    runs: integer("runs").notNull().default(0),
  },
  (t) => [
    check("daily_budget_spent_nonneg", sql`${t.spentUsd} >= 0`),
    check("daily_budget_reserved_nonneg", sql`${t.reservedUsd} >= 0`),
    check("daily_budget_runs_nonneg", sql`${t.runs} >= 0`),
  ],
);

/** Idempotent posting claim: the primary key on run_id is the claim (ADR-019). */
export const postedReviews = pgTable("posted_reviews", {
  runId: uuid("run_id")
    .primaryKey()
    .references(() => reviewRuns.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["pending", "posted", "failed"] }).notNull(),
  headSha: text("head_sha").notNull(),
  commentIdxs: jsonb("comment_idxs").$type<number[]>().notNull(),
  payload: jsonb("payload"),
  githubReviewId: bigint("github_review_id", { mode: "number" }),
  htmlUrl: text("html_url"),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  postedAt: ts("posted_at"),
});

/** GitHub read cache keyed by head SHA, so a PR is fetched once per commit. */
export const githubCache = pgTable(
  "github_cache",
  {
    owner: text("owner").notNull(),
    repo: text("repo").notNull(),
    headSha: text("head_sha").notNull(),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    fetchedAt: ts("fetched_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.repo, t.headSha, t.key] })],
);

/** One evaluation run over a dataset version. */
export const evalRuns = pgTable("eval_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  datasetVersion: text("dataset_version").notNull(),
  model: text("model").notNull(),
  engine: text("engine", { enum: opts(EngineKind) }).notNull(),
  promptVersion: text("prompt_version").notNull(),
  trials: integer("trials").notNull().default(1),
  synthetic: boolean("synthetic").notNull().default(false),
  gitSha: text("git_sha"),
  precision: real("precision"),
  recall: real("recall"),
  f1: real("f1"),
  criticalRecall: real("critical_recall"),
  costMedianUsd: usd("cost_median_usd"),
  latencyP95Ms: integer("latency_p95_ms"),
  /** Validated `EvalRunSummary` with per-case results. */
  summary: jsonb("summary").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Per-client request counter for the public demo (hashed client key, fixed time window). */
export const demoRateLimit = pgTable(
  "demo_rate_limit",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
