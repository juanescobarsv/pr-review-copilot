import { integer, jsonb, numeric, pgTable, text, timestamp, uuid, date } from "drizzle-orm/pg-core";

/** One agent review of one pull request. */
export const reviewRuns = pgTable("review_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  prUrl: text("pr_url").notNull(),
  model: text("model").notNull(),
  status: text("status", { enum: ["queued", "running", "succeeded", "failed"] }).notNull(),
  riskScore: integer("risk_score"),
  result: jsonb("result"),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  latencyMs: integer("latency_ms"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Daily spend counter used as the demo budget guard (CLAUDE.md: Postgres counter, no Upstash). */
export const dailyBudget = pgTable("daily_budget", {
  day: date("day").primaryKey(),
  spentUsd: numeric("spent_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  runs: integer("runs").notNull().default(0),
});
