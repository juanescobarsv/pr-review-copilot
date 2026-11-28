import { describe, expect, it, vi } from "vitest";
import { OrderService } from "../src/orders/service.js";

const product = { id: "p1", name: "Mug", priceCents: 1200, stock: 3 };

function makeService(stock = 3) {
  const insert = vi.fn(async () => undefined);
  const sendOrderConfirmation = vi.fn(async () => undefined);
  const service = new OrderService(
    { insert, listByCustomer: vi.fn(async () => []) } as never,
    { findById: vi.fn(async () => ({ ...product, stock })) } as never,
    { sendOrderConfirmation },
  );
  return { service, insert, sendOrderConfirmation };
}

const input = { customerId: "c1", customerEmail: "c1@example.com", items: [{ productId: "p1", quantity: 2 }] };

describe("OrderService.create", () => {
  it("stores a priced order", async () => {
    const { service, insert } = makeService();
    const order = await service.create(input);
    expect(order.totalCents).toBeGreaterThan(2400);
    expect(insert).toHaveBeenCalledOnce();
  });

  it("sends a confirmation email", async () => {
    const { service, sendOrderConfirmation } = makeService();
    const order = await service.create(input);
    expect(sendOrderConfirmation).toHaveBeenCalledWith("c1@example.com", order);
  });

  it("rejects an order above the stock", async () => {
    const { service, sendOrderConfirmation } = makeService(1);
    await expect(service.create(input)).rejects.toThrow(/out of stock/);
    expect(sendOrderConfirmation).not.toHaveBeenCalled();
  });
});
