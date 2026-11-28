import type { Db } from "../db.js";

export interface Refund {
  id: string;
  orderId: string;
  amountCents: number;
  reason: string;
  createdAt: string;
}

export class RefundRepository {
  constructor(private readonly db: Db) {}

  async insert(refund: Refund): Promise<void> {
    await this.db.query(
      "INSERT INTO refunds (id, order_id, amount_cents, reason, created_at) VALUES ($1, $2, $3, $4, $5)",
      [refund.id, refund.orderId, refund.amountCents, refund.reason, refund.createdAt],
    );
  }

  async setStatus(id: string, status: "issued" | "failed"): Promise<void> {
    await this.db.query("UPDATE refunds SET status = $2 WHERE id = $1", [id, status]);
  }

  /** Sum of the order's pending and issued refunds, in cents. */
  async totalForOrder(orderId: string): Promise<number> {
    const res = await this.db.query<{ total: string | null }>(
      "SELECT sum(amount_cents) AS total FROM refunds WHERE order_id = $1 AND status <> 'failed'",
      [orderId],
    );
    return Number(res.rows[0]?.total ?? 0);
  }
}
