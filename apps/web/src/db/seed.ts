/**
 * Seeds demo data (ADR-022): 12 `source = seed` runs with comments and tool calls, plus one eval
 * run per model from `evals/results` (real `v1` files when any exist, else the synthetic fixture).
 * Idempotent: rows have deterministic ids and are replaced.
 * Run with `pnpm --filter @prc/web db:seed` (uses `DATABASE_URL`).
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { EvalRunSummary, ModelId } from "@prc/shared";
import type { Db } from "./client";
import { evalRuns, reviewComments, reviewRuns, toolCalls } from "./schema";
import { seedRunSpecs, seedSha, seedUuid, specCostUsd, type SeedRunSpec } from "./seed-data/runs";

/** Repo-root `evals/results` (this file lives in `apps/web/src/db`). */
export const DEFAULT_RESULTS_DIR = resolve(__dirname, "../../../../evals/results");

export interface SeedOptions {
  /** Reference time; run ages are relative to it. */
  now?: Date;
  resultsDir?: string;
}

export interface SeedReport {
  runs: number;
  comments: number;
  toolCalls: number;
  evalRuns: number;
  evalSource: "v1" | "fixture";
}

const HOUR = 3_600_000;

const resultFile = (model: string) => `${model}.json`;

/** Models with a real `v1` result file. Only the Haiku baseline is published so far (docs/evals.md). */
export function v1Models(resultsDir: string): ModelId[] {
  const v1 = join(resultsDir, "v1");
  return ModelId.options.filter((m) => existsSync(join(v1, resultFile(m))));
}

/**
 * `v1` as soon as ANY model has a real result file (only those models are shown), otherwise the
 * synthetic `fixture` set for every model. Real and synthetic rows are never mixed on /evals.
 */
export function pickEvalSource(resultsDir: string): "v1" | "fixture" {
  return v1Models(resultsDir).length > 0 ? "v1" : "fixture";
}

function loadEvalSummaries(
  resultsDir: string,
  source: "v1" | "fixture",
): { id: string; summary: EvalRunSummary }[] {
  const dir = join(resultsDir, source);
  const models = source === "v1" ? v1Models(resultsDir) : ModelId.options;
  return models.map((model) => {
    const f = resultFile(model);
    const parsed = EvalRunSummary.parse(JSON.parse(readFileSync(join(dir, f), "utf8")));
    if (parsed.model !== model)
      throw new Error(`${join(source, f)} holds results for ${parsed.model}`);
    // Fixture results are hand-written: force the label even if a file forgets it (ADR-022).
    const summary = source === "fixture" ? { ...parsed, synthetic: true } : parsed;
    return { id: seedUuid(`eval:${source}:${f}`), summary };
  });
}

function runRow(spec: SeedRunSpec, now: Date) {
  const usage = spec.requests.reduce(
    (a, r) => ({
      inputTokens: a.inputTokens + r.inputTokens,
      outputTokens: a.outputTokens + r.outputTokens,
      cacheReadTokens: a.cacheReadTokens + r.cacheReadTokens,
      cacheWriteTokens: a.cacheWriteTokens + r.cacheWriteTokens,
    }),
    { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  );
  const createdAt = new Date(now.getTime() - spec.ageHours * HOUR);
  const cost = specCostUsd(spec);
  return {
    id: seedUuid(`run:${spec.key}`),
    prUrl: `https://github.com/${spec.owner}/${spec.repo}/pull/${spec.prNumber}`,
    owner: spec.owner,
    repo: spec.repo,
    prNumber: spec.prNumber,
    headSha: spec.headSha ?? seedSha(spec.key, "head"),
    baseSha: spec.baseSha ?? seedSha(spec.key, "base"),
    repoPrivate: spec.repoPrivate,
    source: "seed" as const,
    engine: spec.engine,
    model: spec.model,
    keySource: spec.keySource ?? "server",
    status: spec.status,
    partial: spec.partial ?? false,
    skippedFiles: spec.skippedFiles ?? [],
    sampleId: spec.sampleId ?? null,
    riskScore: spec.result?.riskScore ?? null,
    summary: spec.result?.summary ?? null,
    result: spec.result ?? null,
    repaired: spec.repaired ?? false,
    turns: spec.requests.length,
    ...usage,
    costUsd: cost,
    sdkCostUsd: spec.engine === "agent-sdk" ? cost : null,
    reservedUsd: "0",
    budgetDay: null,
    latencyMs: spec.latencyMs,
    firstEventMs: spec.firstEventMs,
    errorCode: spec.errorCode ?? null,
    errorMessage: spec.errorMessage ?? null,
    traceId: null,
    promptVersion: "seed",
    createdAt,
    finishedAt: new Date(createdAt.getTime() + spec.latencyMs),
  };
}

/** Replaces the seed rows; never touches rows with other ids. */
export async function seedDatabase(db: Db, options: SeedOptions = {}): Promise<SeedReport> {
  const now = options.now ?? new Date();
  const resultsDir = options.resultsDir ?? DEFAULT_RESULTS_DIR;
  const specs = seedRunSpecs();
  const evalSource = pickEvalSource(resultsDir);
  const evals = loadEvalSummaries(resultsDir, evalSource);

  const runIds = specs.map((s) => seedUuid(`run:${s.key}`));
  // Both result sets are cleared so switching from `fixture` to `v1` leaves no synthetic row behind.
  const allEvalIds = (["v1", "fixture"] as const).flatMap((src) =>
    ModelId.options.map((m) => seedUuid(`eval:${src}:${resultFile(m)}`)),
  );

  // No interactive transactions (ADR-017): deletes cascade to comments and tool calls.
  await db
    .delete(reviewRuns)
    .where(and(eq(reviewRuns.source, "seed"), inArray(reviewRuns.id, runIds)));
  await db.delete(evalRuns).where(inArray(evalRuns.id, allEvalIds));

  let comments = 0;
  let tools = 0;
  for (const spec of specs) {
    const row = runRow(spec, now);
    await db.insert(reviewRuns).values(row);
    const cs = (spec.result?.comments ?? []).map((c, idx) => ({
      runId: row.id,
      idx,
      path: c.path,
      line: c.line,
      endLine: c.endLine ?? null,
      severity: c.severity,
      category: c.category,
      title: c.title,
      body: c.body,
      suggestion: c.suggestion ?? null,
    }));
    if (cs.length > 0) await db.insert(reviewComments).values(cs);
    const ts = spec.tools.map((t, i) => ({
      runId: row.id,
      seq: i + 1,
      turn: t.turn,
      tool: t.tool,
      input: t.input,
      ok: t.ok,
      errorCode: t.errorCode ?? null,
      durationMs: t.durationMs,
      outputBytes: t.outputBytes,
      truncated: t.truncated ?? false,
      startedAt: new Date(row.createdAt.getTime() + 300 + i * 400),
    }));
    if (ts.length > 0) await db.insert(toolCalls).values(ts);
    comments += cs.length;
    tools += ts.length;
  }

  for (const { id, summary: s } of evals) {
    await db.insert(evalRuns).values({
      id,
      datasetVersion: s.datasetVersion,
      model: s.model,
      engine: s.engine,
      promptVersion: s.promptVersion,
      trials: s.trials,
      synthetic: s.synthetic,
      gitSha: s.gitSha,
      precision: s.metrics.precision,
      recall: s.metrics.recall,
      f1: s.metrics.f1,
      criticalRecall: s.metrics.criticalRecall,
      costMedianUsd: s.metrics.costMedianUsd.toFixed(6),
      latencyP95Ms: s.metrics.latencyP95Ms,
      summary: s,
      createdAt: new Date(s.createdAt),
    });
  }

  return { runs: specs.length, comments, toolCalls: tools, evalRuns: evals.length, evalSource };
}

async function main(): Promise<void> {
  const { loadRootEnv } = await import("../lib/root-env");
  loadRootEnv();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const { createDb } = await import("./client");
  // Host and database name only: the URL carries credentials.
  const target = new URL(url);
  console.log(`seeding host=${target.hostname} database=${target.pathname.slice(1)}`);
  const report = await seedDatabase(createDb(url));
  console.log(
    `seeded ${report.runs} runs, ${report.comments} comments, ${report.toolCalls} tool calls, ${report.evalRuns} eval runs (${report.evalSource})`,
  );
  process.exit(0);
}

if (process.argv[1]?.endsWith("db/seed.ts")) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "seed failed");
    process.exit(1);
  });
}
