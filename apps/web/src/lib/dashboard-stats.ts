import { cacheReadShare, type ModelId, type RunSummary } from "@prc/shared";

/** A `running` row older than this is an orphan (the stale sweep reaps it, ADR-018). */
export const ORPHAN_AFTER_MS = 10 * 60_000;

export type RunKind = "reviewed" | "refused" | "running" | "orphaned" | "cancelled";

const totalTokens = (r: RunSummary): number =>
  r.usage.inputTokens + r.usage.outputTokens + r.usage.cacheReadTokens + r.usage.cacheWriteTokens;

/**
 * How a run appears. A failed run with no tokens and no cost never called the model (budget
 * refusal or an early failure): it is listed as "refused" and kept out of every statistic.
 */
export function classifyRun(r: RunSummary, now: number): RunKind {
  if (r.status === "running") {
    const age = now - Date.parse(r.createdAt);
    return Number.isFinite(age) && age > ORPHAN_AFTER_MS ? "orphaned" : "running";
  }
  if (r.status === "cancelled") return "cancelled";
  if (totalTokens(r) === 0 && r.costUsd === 0) return "refused";
  return "reviewed";
}

/**
 * Runs that count toward percentiles and cost: a model call happened, the run ended, and it is
 * not a `recorded` run (ADR-022). Seed runs count and stay labelled in the table.
 */
export function isStatRun(r: RunSummary, now: number): boolean {
  return r.source !== "recorded" && classifyRun(r, now) === "reviewed";
}

/** Nearest-rank percentile (p in 0..100) of a list; null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? null;
}

export interface GroupStats {
  runs: number;
  latencyP50Ms: number | null;
  latencyP95Ms: number | null;
  costMedianUsd: number | null;
  costP95Usd: number | null;
  /** Cache reads over prompt tokens across the group, 0..1; null when empty. */
  cacheShare: number | null;
}

export function summarize(runs: readonly RunSummary[]): GroupStats {
  const latencies = runs.flatMap((r) => (r.latencyMs === null ? [] : [r.latencyMs]));
  const costs = runs.map((r) => r.costUsd);
  const pooled = runs.reduce(
    (a, r) => ({
      inputTokens: a.inputTokens + r.usage.inputTokens,
      outputTokens: a.outputTokens + r.usage.outputTokens,
      cacheReadTokens: a.cacheReadTokens + r.usage.cacheReadTokens,
      cacheWriteTokens: a.cacheWriteTokens + r.usage.cacheWriteTokens,
    }),
    { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  );
  return {
    runs: runs.length,
    latencyP50Ms: percentile(latencies, 50),
    latencyP95Ms: percentile(latencies, 95),
    costMedianUsd: percentile(costs, 50),
    costP95Usd: percentile(costs, 95),
    cacheShare: runs.length === 0 ? null : cacheReadShare(pooled),
  };
}

export interface DashboardStats {
  overall: GroupStats;
  /** Counted runs that are invented seed data, not model calls. */
  seedRuns: number;
  byModel: Record<ModelId, GroupStats>;
  /** Listed runs left out of every statistic, by reason. */
  excluded: { recorded: number; noModelCall: number; unfinished: number };
}

export function dashboardStats(runs: readonly RunSummary[], now: number): DashboardStats {
  const counted = runs.filter((r) => isStatRun(r, now));
  const excluded = { recorded: 0, noModelCall: 0, unfinished: 0 };
  for (const r of runs) {
    if (isStatRun(r, now)) continue;
    const kind = classifyRun(r, now);
    if (r.source === "recorded") excluded.recorded += 1;
    else if (kind === "refused") excluded.noModelCall += 1;
    else excluded.unfinished += 1;
  }
  return {
    overall: summarize(counted),
    seedRuns: counted.filter((r) => r.source === "seed").length,
    byModel: {
      "claude-haiku-5-5": summarize(counted.filter((r) => r.model === "claude-haiku-5-5")),
      "claude-sonnet-5-5": summarize(counted.filter((r) => r.model === "claude-sonnet-5-5")),
    },
    excluded,
  };
}

export const formatUsd = (n: number | null): string =>
  n === null ? "n/a" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;

export const formatMs = (n: number | null): string =>
  n === null ? "n/a" : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`;

export const formatPercent = (n: number | null): string =>
  n === null ? "n/a" : `${Math.round(n * 100)}%`;
