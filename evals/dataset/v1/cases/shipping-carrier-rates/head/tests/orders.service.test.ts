import { describe, expect, it, vi } from "vitest";
import { OrderService } from "../src/orders/service.js";

const product = { id: "p1", name: "Mug", priceCents: 1200, stock: 3 };

function makeService(stock = 3) {
  const insert = vi.fn(async () => undefined);
  const quoteCents = vi.fn(async () => 845);
  const service = new OrderService(
    { insert, listByCustomer: vi.fn(async () => []) } as never,
    { findById: vi.fn(async () => ({ ...product, stock })) } as never,
    { quoteCents } as never,
  );
  return { service, insert, quoteCents };
}

const input = { customerId: "c1", destinationZip: "73301", items: [{ productId: "p1", quantity: 2 }] };

describe("OrderService.create", () => {
  it("stores an order priced with the carrier quote", async () => {
    const { service, insert, quoteCents } = makeService();
    const order = await service.create(input);
    expect(order.totalCents).toBe(2400 + 198 + 845);
    expect(quoteCents).toHaveBeenCalledWith({ destinationZip: "73301", weightGrams: 1000 });
    expect(insert).toHaveBeenCalledOnce();
  });

  it("rejects an order above the stock", async () => {
    const { service } = makeService(1);
    await expect(service.create(input)).rejects.toThrow(/out of stock/);
  });
});
