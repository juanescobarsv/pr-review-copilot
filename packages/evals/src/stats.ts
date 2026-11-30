import type { EvalCase, ReviewResult } from "@prc/shared";
import { applyPrecision, type PrecisionOptions } from "@prc/agent/core";
import { matchPredictions } from "./scoring.js";

/** Counts one case contributes to every metric (one trial). */
export interface CaseCounts {
  caseId: string;
  category: string;
  language: string;
  labels: number;
  matched: number;
  critical: number;
  criticalMatched: number;
  /** Comments of severity `minor` and above. */
  predictions: number;
  truePositives: number;
  /** Clean case with zero major/critical comments. */
  cleanPass: boolean | null;
}

export interface Interval {
  value: number;
  lo: number;
  hi: number;
  /** Denominator behind the interval. */
  n: number;
}

/** Wilson score interval for k successes in n trials (z = 1.96 gives 95%). n = 0 gives 0 with the full 0..1 range. */
export function wilson(k: number, n: number, z = 1.96): Interval {
  if (n === 0) return { value: 0, lo: 0, hi: 1, n: 0 };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { value: p, lo: Math.max(0, center - half), hi: Math.min(1, center + half), n };
}

/** Small seeded PRNG (mulberry32), so a published interval reproduces exactly. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

export function f1Of(tp: number, predictions: number, matched: number, labels: number): number {
  const p = predictions === 0 ? 0 : tp / predictions;
  const r = labels === 0 ? 0 : matched / labels;
  return p + r === 0 ? 0 : (2 * p * r) / (p + r);
}

/**
 * Percentile bootstrap interval for F1: cases (not findings) are resampled with replacement,
 * because findings of one PR are not independent. Deterministic for a given seed.
 */
export function bootstrapF1(
  counts: readonly CaseCounts[],
  options: { resamples?: number; seed?: number } = {},
): Interval {
  const B = options.resamples ?? 2000;
  const rand = seededRandom(options.seed ?? 20261130);
  const point = f1Of(
    sum(counts.map((c) => c.truePositives)),
    sum(counts.map((c) => c.predictions)),
    sum(counts.map((c) => c.matched)),
    sum(counts.map((c) => c.labels)),
  );
  if (counts.length === 0) return { value: 0, lo: 0, hi: 1, n: 0 };
  const samples: number[] = [];
  for (let b = 0; b < B; b++) {
    let tp = 0;
    let pred = 0;
    let matched = 0;
    let labels = 0;
    for (let i = 0; i < counts.length; i++) {
      const c = counts[Math.floor(rand() * counts.length)] as CaseCounts;
      tp += c.truePositives;
      pred += c.predictions;
      matched += c.matched;
      labels += c.labels;
    }
    samples.push(f1Of(tp, pred, matched, labels));
  }
  samples.sort((a, b) => a - b);
  const at = (q: number): number => samples[Math.min(B - 1, Math.max(0, Math.floor(q * B)))] ?? 0;
  return { value: point, lo: at(0.025), hi: at(0.975), n: counts.length };
}

export interface MetricStats {
  cases: number;
  precision: Interval;
  recall: Interval;
  f1: Interval;
  criticalRecall: Interval;
  /** Non-info findings emitted. */
  findings: number;
  cleanPasses: { count: number; total: number } | null;
}

/** Precision, recall, F1 and critical recall with 95% intervals for a set of cases. */
export function metricStats(counts: readonly CaseCounts[], seed?: number): MetricStats {
  const clean = counts.filter((c) => c.cleanPass !== null);
  return {
    cases: counts.length,
    precision: wilson(
      sum(counts.map((c) => c.truePositives)),
      sum(counts.map((c) => c.predictions)),
    ),
    recall: wilson(sum(counts.map((c) => c.matched)), sum(counts.map((c) => c.labels))),
    f1: bootstrapF1(counts, { seed }),
    criticalRecall: wilson(
      sum(counts.map((c) => c.criticalMatched)),
      sum(counts.map((c) => c.critical)),
    ),
    findings: sum(counts.map((c) => c.predictions)),
    cleanPasses:
      clean.length === 0
        ? null
        : { count: clean.filter((c) => c.cleanPass === true).length, total: clean.length },
  };
}

/** Groups counts by `category` or `language` and computes stats per group (sorted by key). */
export function breakdown(
  counts: readonly CaseCounts[],
  key: "category" | "language",
  seed?: number,
): Record<string, MetricStats> {
  const groups = new Map<string, CaseCounts[]>();
  for (const c of counts) groups.set(c[key], [...(groups.get(c[key]) ?? []), c]);
  return Object.fromEntries(
    [...groups.keys()].sort().map((k) => [k, metricStats(groups.get(k) ?? [], seed)]),
  );
}

/** Two intervals that do not overlap are the weakest evidence that two rates differ. */
export function separated(a: Interval, b: Interval): boolean {
  return a.hi < b.lo || b.hi < a.lo;
}

/** Scores stored reviews (after an optional precision filter) into per-case counts. */
export function countCases(
  cases: readonly EvalCase[],
  reviews: ReadonlyMap<string, ReviewResult>,
  options: PrecisionOptions = {},
  trial = 1,
): CaseCounts[] {
  const out: CaseCounts[] = [];
  for (const c of cases) {
    const stored = reviews.get(`${c.id}#${String(trial)}`);
    // A run with no valid review contributes its labels as misses and no predictions.
    const comments = stored === undefined ? [] : applyPrecision(stored, options).comments;
    const m = matchPredictions(c.labels, comments);
    const matched = new Set(m.matchedLabelIds);
    const crit = c.labels.filter((l) => l.severity === "critical");
    out.push({
      caseId: c.id,
      category: c.category ?? c.kind,
      language: c.language ?? "typescript",
      labels: c.labels.length,
      matched: m.matchedLabelIds.length,
      critical: crit.length,
      criticalMatched: crit.filter((l) => matched.has(l.id)).length,
      predictions: m.predictions,
      truePositives: m.truePositives,
      cleanPass:
        c.kind === "clean"
          ? stored !== undefined &&
            !comments.some((x) => x.severity === "major" || x.severity === "critical")
          : null,
    });
  }
  return out;
}

/** One row of the precision/recall trade-off table. */
export interface SweepRow {
  label: string;
  options: PrecisionOptions;
  stats: MetricStats;
}

/** Re-scores the same stored reviews under each configuration (no model calls). */
export function sweep(
  cases: readonly EvalCase[],
  reviews: ReadonlyMap<string, ReviewResult>,
  configs: readonly { label: string; options: PrecisionOptions }[],
  seed?: number,
): SweepRow[] {
  return configs.map((c) => ({
    ...c,
    stats: metricStats(countCases(cases, reviews, c.options), seed),
  }));
}

/** Confidence bars 0 (off), 50, 60, 70, 80, 90, each with and without the critic. */
export const DEFAULT_SWEEP: { label: string; options: PrecisionOptions }[] = [
  { label: "no filter", options: {} },
  ...[50, 60, 70, 80, 90].map((t) => ({
    label: `confidence >= ${String(t)}`,
    options: { minConfidence: t },
  })),
  { label: "critic", options: { dropUnsupported: true } },
  ...[50, 60, 70, 80, 90].map((t) => ({
    label: `critic + confidence >= ${String(t)}`,
    options: { minConfidence: t, dropUnsupported: true },
  })),
];
