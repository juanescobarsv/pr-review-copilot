import { describe, expect, it, vi } from "vitest";
import { CouponService } from "../src/coupons/service.js";
import type { Coupon } from "../src/types.js";

const coupon: Coupon = {
  code: "SPRING10",
  percentOff: 10,
  maxRedemptions: 2,
  redemptions: 0,
  expiresAt: "2030-01-01T00:00:00.000Z",
};

function makeService(overrides: Partial<Coupon> = {}) {
  const setRedemptions = vi.fn(async () => undefined);
  const record = vi.fn(async () => undefined);
  const repo = {
    findByCode: vi.fn(async (code: string) => (code === coupon.code ? { ...coupon, ...overrides } : null)),
    setRedemptions,
    record,
  };
  return { service: new CouponService(repo as never, () => new Date("2026-06-01")), setRedemptions, record };
}

describe("CouponService.redeem", () => {
  it("redeems a valid coupon and counts it", async () => {
    const { service, setRedemptions, record } = makeService();
    await expect(service.redeem("SPRING10", "c1")).resolves.toEqual({ code: "SPRING10", percentOff: 10 });
    expect(setRedemptions).toHaveBeenCalledWith("SPRING10", 1);
    expect(record).toHaveBeenCalledWith("SPRING10", "c1");
  });

  it("rejects an unknown coupon", async () => {
    const { service } = makeService();
    await expect(service.redeem("NOPE", "c1")).rejects.toThrow(/unknown coupon/);
  });

  it("rejects a fully redeemed coupon", async () => {
    const { service } = makeService({ redemptions: 2 });
    await expect(service.redeem("SPRING10", "c1")).rejects.toThrow(/fully redeemed/);
  });
});
