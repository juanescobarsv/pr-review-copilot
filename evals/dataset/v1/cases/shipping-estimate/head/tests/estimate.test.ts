import { describe, expect, it } from "vitest";
import { estimateShipping } from "../src/shipping/estimate.js";

const line = (unitPriceCents: number, quantity: number) => ({
  productId: "p1",
  unitPriceCents,
  quantity,
});

describe("estimateShipping", () => {
  it("charges the flat rate below the threshold", () => {
    expect(estimateShipping([line(1000, 2)])).toEqual({
      subtotalCents: 2000,
      shippingCents: 599,
      freeShippingRemainingCents: 3000,
    });
  });

  it("is free at 50 dollars", () => {
    expect(estimateShipping([line(2500, 2)]).shippingCents).toBe(0);
  });
});
