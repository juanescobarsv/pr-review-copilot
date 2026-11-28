import { describe, expect, it, vi } from "vitest";
import { OrderService } from "../src/orders/service.js";

const product = { id: "p1", name: "Mug", priceCents: 1200, stock: 3 };

function makeService(stock = 3) {
  const insert = vi.fn(async () => undefined);
  const setStock = vi.fn(async () => undefined);
  const service = new OrderService(
    { insert, listByCustomer: vi.fn(async () => []) } as never,
    { findById: vi.fn(async () => ({ ...product, stock })), setStock } as never,
  );
  return { service, insert, setStock };
}

describe("OrderService.create", () => {
  it("stores a priced order", async () => {
    const { service, insert } = makeService();
    const order = await service.create({ customerId: "c1", items: [{ productId: "p1", quantity: 2 }] });
    expect(order.totalCents).toBeGreaterThan(2400);
    expect(insert).toHaveBeenCalledOnce();
  });

  it("takes the ordered units out of stock", async () => {
    const { service, setStock } = makeService(3);
    await service.create({ customerId: "c1", items: [{ productId: "p1", quantity: 2 }] });
    expect(setStock).toHaveBeenCalledWith("p1", 1);
  });

  it("reserves every line of the order", async () => {
    const setStock = vi.fn(async () => undefined);
    const catalog = new Map([
      ["p1", { ...product, stock: 5 }],
      ["p2", { id: "p2", name: "Plate", priceCents: 900, stock: 4 }],
    ]);
    const service = new OrderService(
      { insert: vi.fn(async () => undefined) } as never,
      { findById: vi.fn(async (id: string) => catalog.get(id) ?? null), setStock } as never,
    );
    await service.create({
      customerId: "c1",
      items: [
        { productId: "p1", quantity: 1 },
        { productId: "p2", quantity: 3 },
      ],
    });
    expect(setStock.mock.calls).toEqual([
      ["p1", 4],
      ["p2", 1],
    ]);
  });

  it("rejects an order above the stock", async () => {
    const { service, setStock } = makeService(1);
    await expect(
      service.create({ customerId: "c1", items: [{ productId: "p1", quantity: 2 }] }),
    ).rejects.toThrow(/out of stock/);
    expect(setStock).not.toHaveBeenCalled();
  });
});
