import { describe, expect, it, vi } from "vitest";
import { OrderService } from "../src/orders/service.js";
import type { Order } from "../src/types.js";

const placed: Order = {
  id: "o1",
  customerId: "c1",
  items: [{ productId: "p1", quantity: 1, unitPriceCents: 1200 }],
  totalCents: 1898,
  status: "placed",
  createdAt: "2026-06-01T10:00:00.000Z",
};

function makeService(order: Order | null) {
  const markCancelled = vi.fn(async () => undefined);
  const repo = { findById: vi.fn(async () => order), markCancelled };
  return { service: new OrderService(repo as never, {} as never), markCancelled };
}

describe("OrderService.cancel", () => {
  it("cancels a placed order", async () => {
    const { service, markCancelled } = makeService(placed);
    await expect(service.cancel("o1")).resolves.toMatchObject({ status: "cancelled" });
    expect(markCancelled).toHaveBeenCalledWith("o1");
  });

  it("refuses to cancel a shipped order", async () => {
    const { service } = makeService({ ...placed, status: "shipped" });
    await expect(service.cancel("o1")).rejects.toThrow(/already shipped/);
  });

  it("returns 404 for an unknown order", async () => {
    const { service } = makeService(null);
    await expect(service.cancel("nope")).rejects.toThrow(/not found/);
  });
});
