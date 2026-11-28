import { describe, expect, it, vi } from "vitest";
import { OrderService } from "../src/orders/service.js";

const product = { id: "p1", name: "Mug", priceCents: 1200, stock: 3 };

function makeService(stock = 3) {
  const insert = vi.fn(async () => undefined);
  const service = new OrderService(
    { insert, listByCustomer: vi.fn(async () => []) } as never,
    { findById: vi.fn(async () => ({ ...product, stock })) } as never,
  );
  return { service, insert };
}

describe("OrderService.create", () => {
  it("stores a priced order", async () => {
    const { service, insert } = makeService();
    const order = await service.create({ customerId: "c1", items: [{ productId: "p1", quantity: 2 }] });
    expect(order.totalCents).toBeGreaterThan(2400);
    expect(insert).toHaveBeenCalledOnce();
  });

  it("rejects an order above the stock", async () => {
    const { service } = makeService(1);
    await expect(
      service.create({ customerId: "c1", items: [{ productId: "p1", quantity: 2 }] }),
    ).rejects.toThrow(/out of stock/);
  });
});
