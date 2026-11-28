import type { Db } from "../db.js";
import type { Coupon } from "../types.js";

export class CouponRepository {
  constructor(private readonly db: Db) {}

  async findByCode(code: string): Promise<Coupon | null> {
    const res = await this.db.query<Coupon>(
      `SELECT code, percent_off AS "percentOff", max_redemptions AS "maxRedemptions", redemptions, expires_at AS "expiresAt" FROM coupons WHERE code = '${code}'`,
    );
    return res.rows[0] ?? null;
  }

  async setRedemptions(code: string, redemptions: number): Promise<void> {
    await this.db.query("UPDATE coupons SET redemptions = $1 WHERE code = $2", [redemptions, code]);
  }

  async record(code: string, customerId: string): Promise<void> {
    await this.db.query(
      "INSERT INTO coupon_redemptions (code, customer_id, redeemed_at) VALUES ($1, $2, now())",
      [code, customerId],
    );
  }
}
