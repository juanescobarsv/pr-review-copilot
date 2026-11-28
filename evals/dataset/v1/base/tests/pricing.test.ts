import { describe, expect, it } from "vitest";
import { shippingCents, totalCents } from "../src/pricing.js";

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
});
