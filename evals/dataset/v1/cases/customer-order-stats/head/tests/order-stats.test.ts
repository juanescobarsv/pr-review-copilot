import { describe, expect, it } from "vitest";
import { orderStats } from "../src/stats/order-stats.js";

const order = (totalCents: number) => ({
  id: `o-${totalCents}`,
  customerId: "c1",
  items: [],
  totalCents,
  createdAt: "2026-06-01T10:00:00.000Z",
});

describe("orderStats", () => {
  it("summarises several orders", () => {
    expect(orderStats([order(1000), order(2000), order(4500)])).toEqual({
      orderCount: 3,
      averageOrderCents: 2500,
      largestOrderCents: 4500,
    });
  });

  it("handles a single order", () => {
    expect(orderStats([order(1999)]).averageOrderCents).toBe(1999);
  });
});
