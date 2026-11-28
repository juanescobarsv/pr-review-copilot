import type { Db } from "../db.js";
import { HttpError } from "../http.js";
import type { Order } from "../types.js";

const COLUMNS =
  "id, customer_id AS \"customerId\", items, total_cents AS \"totalCents\", status, created_at AS \"createdAt\"";

export class OrderRepository {
  constructor(private readonly db: Db) {}

  async insert(order: Order): Promise<void> {
    await this.db.query(
      "INSERT INTO orders (id, customer_id, items, total_cents, status, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
      [order.id, order.customerId, JSON.stringify(order.items), order.totalCents, order.status, order.createdAt],
    );
  }

  async findById(id: string): Promise<Order | null> {
    const res = await this.db.query<Order>(`SELECT ${COLUMNS} FROM orders WHERE id = $1`, [id]);
    return res.rows[0] ?? null;
  }

  /** Cancels a placed order; fails with 409 when it shipped or was cancelled in the meantime. */
  async markCancelled(id: string): Promise<void> {
    const res = await this.db.query("UPDATE orders SET status = 'cancelled', cancelled_at = now() WHERE id = $1 AND status = 'placed'", [id]);
    if (res.rowCount === 0) throw new HttpError(409, "order can no longer be cancelled");
  }

  async listByCustomer(customerId: string, limit = 20): Promise<Order[]> {
    const res = await this.db.query<Order>(
      `SELECT ${COLUMNS} FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [customerId, limit],
    );
    return res.rows;
  }
}
