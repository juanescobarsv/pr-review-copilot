import { describe, expect, it, vi } from "vitest";
import { WebhookDispatcher } from "../src/webhooks/dispatcher.js";

const order = { id: "o1", customerId: "c1", items: [], totalCents: 2764, createdAt: "2026-06-01T10:00:00.000Z" };
const subs = async () => [
  { id: "wh-warehouse", url: "https://warehouse.example/hooks/orders" },
  { id: "wh-erp", url: "https://erp.example/hooks/orders" },
];

describe("WebhookDispatcher.orderPlaced", () => {
  it("posts the order to every subscription", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await new WebhookDispatcher(subs, fetchImpl as never).orderPlaced(order);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("retries a failed delivery", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 204 }));
    await new WebhookDispatcher(async () => [{ id: "wh-erp", url: "https://erp.example/hooks/orders" }], fetchImpl).orderPlaced(order);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
