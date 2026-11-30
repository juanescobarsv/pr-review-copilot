import { describe, expect, it } from "vitest";
import { averageMinutes, medianMinutes } from "../src/reports/resolution.js";

describe("averageMinutes", () => {
  it("is null without data", () => {
    expect(averageMinutes([])).toBeNull();
  });

  it("averages the durations", () => {
    expect(averageMinutes([10, 20, 30])).toBe(20);
  });
});

describe("medianMinutes", () => {
  it("is null without data", () => {
    expect(medianMinutes([])).toBeNull();
  });

  it("takes the middle of an odd list", () => {
    expect(medianMinutes([3, 1, 2])).toBe(2);
  });

  it("averages the two middle values of an even list", () => {
    expect(medianMinutes([4, 1, 3, 2])).toBe(2.5);
  });
});
