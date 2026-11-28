import { describe, expect, it } from "vitest";
import { ZERO_USAGE, addUsage } from "./usage.js";

describe("addUsage", () => {
  it("sums every field", () => {
    const a = { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 };
    const b = { inputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 40 };
    expect(addUsage(a, b)).toEqual({
      inputTokens: 11,
      outputTokens: 22,
      cacheReadTokens: 33,
      cacheWriteTokens: 44,
    });
  });

  it("treats ZERO_USAGE as identity and does not mutate inputs", () => {
    const a = { inputTokens: 5, outputTokens: 6, cacheReadTokens: 7, cacheWriteTokens: 8 };
    expect(addUsage(ZERO_USAGE, a)).toEqual(a);
    expect(ZERO_USAGE).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it("accumulates a running total across requests", () => {
    const req = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 0 };
    const total = [req, req, req].reduce(addUsage, ZERO_USAGE);
    expect(total.inputTokens).toBe(300);
    expect(total.cacheReadTokens).toBe(150);
  });
});
