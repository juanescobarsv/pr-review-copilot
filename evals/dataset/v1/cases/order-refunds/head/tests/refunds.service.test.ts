import { describe, expect, it, vi } from "vitest";
import { RefundService } from "../src/refunds/service.js";

const order = { id: "o1", customerId: "c1", items: [], totalCents: 2764, createdAt: "2026-06-01T10:00:00.000Z" };

function makeService(alreadyRefunded = 0) {
  const insert = vi.fn(async () => undefined);
  const refund = vi.fn(async () => undefined);
  const service = new RefundService(
    { findById: vi.fn(async (id: string) => (id === "o1" ? order : null)) } as never,
    { insert, setStatus: vi.fn(async () => undefined), totalForOrder: vi.fn(async () => alreadyRefunded) } as never,
    { refund },
  );
  return { service, insert, refund };
}

describe("RefundService.refund", () => {
  it("refunds the full order amount", async () => {
    const { service, insert, refund } = makeService();
    const result = await service.refund("o1", 2764, "damaged in transit");
    expect(result).toMatchObject({ orderId: "o1", amountCents: 2764 });
    expect(refund).toHaveBeenCalledWith("o1", 2764, result.id);
    expect(insert).toHaveBeenCalledOnce();
  });

  it("returns 404 for an unknown order", async () => {
    const { service } = makeService();
    await expect(service.refund("nope", 100, "duplicate charge")).rejects.toThrow(/not found/);
  });
});
