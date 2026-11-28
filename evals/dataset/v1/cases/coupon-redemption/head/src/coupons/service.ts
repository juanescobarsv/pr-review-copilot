import { HttpError } from "../http.js";
import type { Coupon } from "../types.js";
import type { CouponRepository } from "./repository.js";

export interface Redemption {
  code: string;
  percentOff: number;
}

export class CouponService {
  constructor(
    private readonly coupons: CouponRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async redeem(code: string, customerId: string): Promise<Redemption> {
    const coupon = await this.coupons.findByCode(code);
    if (!coupon) throw new HttpError(404, "unknown coupon");
    this.assertUsable(coupon);

    // Count the redemption, then remember who used it.
    await this.coupons.setRedemptions(coupon.code, coupon.redemptions + 1);
    await this.coupons.record(coupon.code, customerId);
    return { code: coupon.code, percentOff: coupon.percentOff };
  }

  private assertUsable(coupon: Coupon): void {
    if (new Date(coupon.expiresAt) < this.now()) {
      throw new HttpError(410, "coupon expired");
    }
    if (coupon.redemptions >= coupon.maxRedemptions) {
      throw new HttpError(409, "coupon fully redeemed");
    }
  }
}
