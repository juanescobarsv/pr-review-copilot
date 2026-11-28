import { describe, expect, it } from "vitest";
import { breakdown, shippingCents, taxCents, totalCents } from "../src/pricing.js";

describe("pricing", () => {
  it("charges shipping below the free-shipping threshold", () => {
    expect(shippingCents(4999)).toBe(599);
  });

  it("ships free from 50 dollars", () => {
    expect(shippingCents(5000)).toBe(0);
  });

  it("adds tax and shipping to the subtotal", () => {
    const total = totalCents([{ productId: "p1", quantity: 2, unitPriceCents: 1000 }]);
    expect(total).toBe(2000 + 165 + 599);
  });

  it("rounds tax to whole cents", () => {
    expect(taxCents(1999)).toBe(165);
  });

  it("returns every component of the total", () => {
    const items = [
      { productId: "p1", quantity: 2, unitPriceCents: 1000 },
      { productId: "p2", quantity: 1, unitPriceCents: 3500 },
    ];
    expect(breakdown(items)).toEqual({
      subtotalCents: 5500,
      taxCents: 454,
      shippingCents: 0,
      totalCents: 5954,
    });
  });

  it("matches totalCents", () => {
    const items = [{ productId: "p1", quantity: 3, unitPriceCents: 700 }];
    expect(breakdown(items).totalCents).toBe(totalCents(items));
  });
});
