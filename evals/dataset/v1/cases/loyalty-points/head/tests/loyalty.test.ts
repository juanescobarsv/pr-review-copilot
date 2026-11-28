import { describe, expect, it } from "vitest";
import { pointsFor, pointsForOrder, pointsToNextTier, tierFor } from "../src/loyalty/points.js";

const order = (totalCents: number) => ({
  id: `o-${totalCents}`,
  customerId: "c1",
  items: [],
  totalCents,
  createdAt: "2026-06-01T10:00:00.000Z",
});

describe("loyalty points", () => {
  it("earns one point per whole dollar", () => {
    expect(pointsForOrder(order(2764))).toBe(27);
  });

  it("has no points without orders", () => {
    expect(pointsFor([])).toBe(0);
  });

  it("maps points to tiers at the thresholds", () => {
    expect(tierFor(0)).toBe("bronze");
    expect(tierFor(249)).toBe("bronze");
    expect(tierFor(250)).toBe("silver");
    expect(tierFor(1000)).toBe("gold");
  });

  it("reports the points needed for the next tier", () => {
    expect(pointsToNextTier(200)).toBe(50);
    expect(pointsToNextTier(1200)).toBeNull();
  });
});
