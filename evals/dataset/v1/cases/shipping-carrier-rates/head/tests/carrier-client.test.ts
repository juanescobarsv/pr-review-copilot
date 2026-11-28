import { describe, expect, it, vi } from "vitest";
import { totalCents } from "../src/pricing.js";
import { CarrierClient } from "../src/shipping/carrier-client.js";

describe("CarrierClient.quoteCents", () => {
  it("returns the carrier quote", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ amount_cents: 845 })));
    const client = new CarrierClient(fetchImpl as never);
    await expect(client.quoteCents({ destinationZip: "73301", weightGrams: 1000 })).resolves.toBe(845);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe("totalCents with a carrier quote", () => {
  it("uses the quote below the free-shipping threshold", () => {
    expect(totalCents([{ productId: "p1", quantity: 2, unitPriceCents: 1000 }], 845)).toBe(2000 + 165 + 845);
  });

  it("still ships free from 50 dollars", () => {
    expect(totalCents([{ productId: "p1", quantity: 5, unitPriceCents: 1000 }], 845)).toBe(5000 + 413);
  });
});
