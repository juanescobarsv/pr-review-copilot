import type { RunSummary } from "@prc/shared";
import { describe, expect, it } from "vitest";
import {
  classifyRun,
  dashboardStats,
  formatMs,
  formatPercent,
  formatUsd,
  percentile,
} from "./dashboard-stats";

const NOW = Date.parse("2026-11-28T12:00:00.000Z");
const run = (p: Partial<RunSummary> = {}): RunSummary => ({
  id: "00000000-0000-4000-8000-000000000001",
  prUrl: "https://github.com/o/r/pull/1",
  owner: "o",
  repo: "r",
  prNumber: 1,
  headSha: null,
  source: "live",
  engine: "agent-sdk",
  model: "claude-haiku-5-5",
  keySource: "server",
  status: "succeeded",
  usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 100, cacheWriteTokens: 0 },
  riskScore: 10,
  commentCount: 1,
  costUsd: 0.01,
  latencyMs: 1000,
  createdAt: "2026-11-28T11:00:00.000Z",
  ...p,
});
const zero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

describe("percentile", () => {
  it("uses nearest rank and handles empty and single inputs", () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([4, 1, 3, 2], 50)).toBe(2);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });
});

describe("classifyRun", () => {
  it("separates refused, running, orphaned and cancelled runs", () => {
    expect(classifyRun(run({ status: "failed", usage: zero, costUsd: 0 }), NOW)).toBe("refused");
    expect(classifyRun(run({ status: "failed" }), NOW)).toBe("reviewed");
    expect(
      classifyRun(run({ status: "running", createdAt: "2026-11-28T11:59:00.000Z" }), NOW),
    ).toBe("running");
    expect(classifyRun(run({ status: "running" }), NOW)).toBe("orphaned");
    expect(classifyRun(run({ status: "cancelled" }), NOW)).toBe("cancelled");
  });
});

describe("dashboardStats", () => {
  it("excludes recorded, refused and unfinished runs from percentiles and cost", () => {
    const runs = [
      run({ latencyMs: 1000, costUsd: 0.01 }),
      run({ latencyMs: 3000, costUsd: 0.03 }),
      run({ model: "claude-sonnet-5-5", latencyMs: 9000, costUsd: 0.2 }),
      run({ source: "recorded", latencyMs: 99999, costUsd: 9 }),
      run({ status: "failed", usage: zero, costUsd: 0, latencyMs: 5 }),
      run({ status: "running", latencyMs: null }),
    ];
    const s = dashboardStats(runs, NOW);
    expect(s.overall.runs).toBe(3);
    expect(s.overall.latencyP95Ms).toBe(9000);
    expect(s.byModel["claude-haiku-5-5"].latencyP50Ms).toBe(1000);
    expect(s.byModel["claude-sonnet-5-5"].costMedianUsd).toBe(0.2);
    expect(s.excluded).toEqual({ recorded: 1, noModelCall: 1, unfinished: 1 });
    expect(s.overall.cacheShare).toBeCloseTo(0.5);
  });

  it("returns nulls for an empty list", () => {
    const s = dashboardStats([], NOW);
    expect(s.overall).toMatchObject({ runs: 0, latencyP50Ms: null, cacheShare: null });
  });
});

describe("formatters", () => {
  it("formats values and null", () => {
    expect(formatUsd(null)).toBe("n/a");
    expect(formatUsd(0.0042)).toBe("$0.0042");
    expect(formatUsd(1.234)).toBe("$1.23");
    expect(formatMs(850)).toBe("850 ms");
    expect(formatMs(12_300)).toBe("12.3 s");
    expect(formatPercent(0.456)).toBe("46%");
  });
});
