import { describe, expect, it, vi } from "vitest";
import { OrderService } from "../src/orders/service.js";
import type { Order } from "../src/types.js";

const order: Order = {
  id: "o1",
  customerId: "c1",
  items: [
    { productId: "p1", quantity: 2, unitPriceCents: 1200 },
    { productId: "gone", quantity: 1, unitPriceCents: 500 },
  ],
  totalCents: 3497,
  createdAt: "2026-06-01T10:00:00.000Z",
};

function makeService() {
  const findById = vi.fn(async (id: string) =>
    id === "p1" ? { id: "p1", name: "Mug", priceCents: 1200, stock: 3 } : null,
  );
  const service = new OrderService(
    { insert: vi.fn(), listByCustomer: vi.fn(async () => [order]) } as never,
    { findById } as never,
  );
  return { service, findById };
}

describe("OrderService.list", () => {
  it("adds product names to each line", async () => {
    const { service } = makeService();
    const [view] = await service.list("c1");
    expect(view?.items.map((i) => i.name)).toEqual(["Mug", "Unavailable product"]);
  });

  it("keeps quantities and prices from the order", async () => {
    const { service } = makeService();
    const [view] = await service.list("c1");
    expect(view?.items[0]).toMatchObject({ quantity: 2, unitPriceCents: 1200 });
  });
});
