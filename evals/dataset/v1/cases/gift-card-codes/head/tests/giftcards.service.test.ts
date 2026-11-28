import { describe, expect, it, vi } from "vitest";
import { generateCode, GiftCardService } from "../src/giftcards/service.js";

function makeService(balanceCents = 5000) {
  const create = vi.fn(async () => undefined);
  const setBalance = vi.fn(async () => undefined);
  const findByCode = vi.fn(async (code: string) => (code === "KNOWN" ? { code, balanceCents } : null));
  const service = new GiftCardService({ create, setBalance, findByCode } as never);
  return { service, create, setBalance };
}

describe("gift cards", () => {
  it("generates 12-character codes", () => {
    expect(generateCode()).toMatch(/^[A-Z2-9]{12}$/);
  });

  it("stores a new card", async () => {
    const { service, create } = makeService();
    const card = await service.issue(2500);
    expect(create).toHaveBeenCalledWith(card);
  });

  it("rejects a non-positive balance", async () => {
    const { service } = makeService();
    await expect(service.issue(0)).rejects.toThrow(/positive integer/);
  });

  it("reduces the balance on redemption", async () => {
    const { service, setBalance } = makeService(5000);
    await expect(service.redeem("KNOWN", 1200)).resolves.toBe(3800);
    expect(setBalance).toHaveBeenCalledWith("KNOWN", 3800);
  });

  it("rejects an unknown code", async () => {
    const { service } = makeService();
    await expect(service.redeem("NOPE", 100)).rejects.toThrow(/unknown gift card/);
  });
});
