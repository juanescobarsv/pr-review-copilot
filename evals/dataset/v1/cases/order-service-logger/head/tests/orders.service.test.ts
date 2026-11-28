import { describe, expect, it, vi } from "vitest";
import { OrderService } from "../src/orders/service.js";

const product = { id: "p1", name: "Mug", priceCents: 1200, stock: 3 };

function makeService(stock = 3) {
  const insert = vi.fn(async () => undefined);
  const logger = { info: vi.fn(), warn: vi.fn() };
  const service = new OrderService(
    { insert, listByCustomer: vi.fn(async () => []) } as never,
    { findById: vi.fn(async () => ({ ...product, stock })) } as never,
    logger,
  );
  return { service, insert, logger };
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

  it("logs the order id and size but not the customer", async () => {
    const { service, logger } = makeService();
    const order = await service.create({ customerId: "c1", items: [{ productId: "p1", quantity: 1 }] });
    expect(logger.info).toHaveBeenCalledWith("order created", {
      orderId: order.id,
      lines: 1,
      totalCents: order.totalCents,
    });
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain("c1");
  });

  it("logs a rejected order", async () => {
    const { service, logger } = makeService(0);
    await expect(
      service.create({ customerId: "c1", items: [{ productId: "p1", quantity: 1 }] }),
    ).rejects.toThrow();
    expect(logger.warn).toHaveBeenCalledWith("order rejected: out of stock", { productId: "p1" });
  });
});
