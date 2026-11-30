import { describe, expect, it } from "vitest";
import {
  bootstrapF1,
  breakdown,
  f1Of,
  metricStats,
  separated,
  wilson,
  type CaseCounts,
} from "./stats.js";

const c = (o: Partial<CaseCounts>): CaseCounts => ({
  caseId: "x",
  category: "security",
  language: "go",
  labels: 1,
  matched: 1,
  critical: 0,
  criticalMatched: 0,
  predictions: 1,
  truePositives: 1,
  cleanPass: null,
  ...o,
});

describe("wilson", () => {
  it("matches published reference values", () => {
    const w = wilson(8, 10);
    expect(w.value).toBeCloseTo(0.8, 6);
    expect(w.lo).toBeCloseTo(0.4902, 3);
    expect(w.hi).toBeCloseTo(0.9433, 3);
  });
  it("stays inside 0..1 at the extremes and handles n = 0", () => {
    expect(wilson(0, 20).lo).toBe(0);
    expect(wilson(20, 20).hi).toBe(1);
    expect(wilson(0, 0)).toEqual({ value: 0, lo: 0, hi: 1, n: 0 });
  });
});

describe("bootstrapF1", () => {
  const counts = Array.from({ length: 30 }, (_, i) =>
    c({ truePositives: i % 3 === 0 ? 0 : 1, matched: i % 4 === 0 ? 0 : 1 }),
  );
  it("is deterministic for a seed and brackets the point estimate", () => {
    const a = bootstrapF1(counts, { seed: 1 });
    expect(bootstrapF1(counts, { seed: 1 })).toEqual(a);
    expect(a.lo).toBeLessThanOrEqual(a.value);
    expect(a.hi).toBeGreaterThanOrEqual(a.value);
    expect(a.lo).toBeLessThan(a.hi);
  });
  it("collapses when every case is identical", () => {
    const same = bootstrapF1(Array.from({ length: 10 }, () => c({})));
    expect(same.lo).toBe(1);
    expect(same.hi).toBe(1);
  });
});

describe("metricStats and breakdown", () => {
  it("pools counts and groups by key", () => {
    const rows = [
      c({ category: "a", language: "go", predictions: 2, truePositives: 1, labels: 2, matched: 1 }),
      c({ category: "a", language: "python" }),
      c({
        category: "clean",
        labels: 0,
        matched: 0,
        predictions: 0,
        truePositives: 0,
        cleanPass: true,
      }),
    ];
    const s = metricStats(rows);
    expect(s.precision.value).toBeCloseTo(2 / 3);
    expect(s.recall.value).toBeCloseTo(2 / 3);
    expect(s.cleanPasses).toEqual({ count: 1, total: 1 });
    expect(Object.keys(breakdown(rows, "category"))).toEqual(["a", "clean"]);
    expect(breakdown(rows, "language")["go"]?.cases).toBe(2);
  });
  it("f1Of is 0 with no predictions and no matches", () => {
    expect(f1Of(0, 0, 0, 5)).toBe(0);
  });
  it("separated only for disjoint intervals", () => {
    expect(separated(wilson(1, 10), wilson(9, 10))).toBe(true);
    expect(separated(wilson(5, 10), wilson(6, 10))).toBe(false);
  });
});
