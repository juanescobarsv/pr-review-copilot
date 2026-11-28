import { describe, expect, it } from "vitest";
import { cacheReadShare, computeCostUsd, ModelId, type TokenUsage } from "./models.js";

const u = (p: Partial<TokenUsage>): TokenUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  ...p,
});

describe("ModelId", () => {
  it("accepts only the two supported models", () => {
    expect(ModelId.safeParse("claude-haiku-5-5").success).toBe(true);
    expect(ModelId.safeParse("claude-sonnet-5-5").success).toBe(true);
    expect(ModelId.safeParse("gpt-4").success).toBe(false);
  });
});

describe("computeCostUsd", () => {
  it("prices Haiku at the base tier up to 100k prompt tokens", () => {
    // 100k prompt tokens exactly stays on the base tier.
    const cost = computeCostUsd("claude-haiku-5-5", [
      u({ inputTokens: 100_000, outputTokens: 1_000_000 }),
    ]);
    expect(cost).toBeCloseTo(0.1 * 0.1 + 0.5, 10);
  });

  it("prices Haiku at the long tier above 100k prompt tokens", () => {
    const cost = computeCostUsd("claude-haiku-5-5", [
      u({ inputTokens: 1_000_000, outputTokens: 1_000_000 }),
    ]);
    expect(cost).toBeCloseTo(0.5 + 2.5, 10);
  });

  it("counts cache reads and writes toward the tier", () => {
    const cost = computeCostUsd("claude-haiku-5-5", [
      u({ inputTokens: 1_000, cacheReadTokens: 99_000, cacheWriteTokens: 1_000 }),
    ]);
    // 101k prompt tokens: long tier.
    expect(cost).toBeCloseTo((1_000 * 0.5 + 99_000 * 0.05 + 1_000 * 0.625) / 1e6, 10);
  });

  it("prices each request by its own prompt length", () => {
    const small = u({ inputTokens: 50_000 });
    const big = u({ inputTokens: 150_000 });
    expect(computeCostUsd("claude-haiku-5-5", [small, big])).toBeCloseTo(
      computeCostUsd("claude-haiku-5-5", [small]) + computeCostUsd("claude-haiku-5-5", [big]),
      10,
    );
    expect(computeCostUsd("claude-haiku-5-5", [small, big])).toBeCloseTo(0.005 + 0.075, 10);
  });

  it("prices cache reads and writes for Haiku base tier", () => {
    // 100k cache-read tokens is still the base tier.
    expect(computeCostUsd("claude-haiku-5-5", [u({ cacheReadTokens: 100_000 })])).toBeCloseTo(
      0.001,
      10,
    );
    expect(computeCostUsd("claude-haiku-5-5", [u({ cacheWriteTokens: 80_000 })])).toBeCloseTo(
      0.01,
      10,
    );
  });

  it("prices Sonnet flat, including cache", () => {
    expect(computeCostUsd("claude-sonnet-5-5", [u({ inputTokens: 1_000_000 })])).toBeCloseTo(2, 10);
    expect(computeCostUsd("claude-sonnet-5-5", [u({ outputTokens: 1_000_000 })])).toBeCloseTo(
      10,
      10,
    );
    expect(computeCostUsd("claude-sonnet-5-5", [u({ cacheReadTokens: 1_000_000 })])).toBeCloseTo(
      0.1,
      10,
    );
    expect(computeCostUsd("claude-sonnet-5-5", [u({ cacheWriteTokens: 1_000_000 })])).toBeCloseTo(
      2.5,
      10,
    );
    expect(computeCostUsd("claude-sonnet-5-5", [u({ inputTokens: 500_000 })])).toBeCloseTo(1, 10);
  });

  it("is zero for no requests", () => {
    expect(computeCostUsd("claude-haiku-5-5", [])).toBe(0);
  });
});

describe("cacheReadShare", () => {
  it("is cache reads over total prompt tokens", () => {
    expect(
      cacheReadShare(u({ inputTokens: 100, cacheReadTokens: 300, cacheWriteTokens: 100 })),
    ).toBeCloseTo(0.6);
  });

  it("is 0 for an empty prompt", () => {
    expect(cacheReadShare(u({ outputTokens: 5 }))).toBe(0);
  });
});
