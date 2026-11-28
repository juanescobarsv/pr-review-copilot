import type { Db } from "../db.js";
import type { Order } from "../types.js";

export class OrderRepository {
  constructor(private readonly db: Db) {}

  async insert(order: Order): Promise<void> {
    await this.db.query(
      "INSERT INTO orders (id, customer_id, items, total_cents, created_at) VALUES ($1, $2, $3, $4, $5)",
      [order.id, order.customerId, JSON.stringify(order.items), order.totalCents, order.createdAt],
    );
  }

  /** One page of a customer's orders, newest first. `page` is 1-based. */
  async listByCustomer(customerId: string, page = 1, pageSize = 20): Promise<Order[]> {
    const res = await this.db.query<Order>(
      "SELECT id, customer_id AS \"customerId\", items, total_cents AS \"totalCents\", created_at AS \"createdAt\" FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3",
      [customerId, pageSize, page * pageSize],
    );
    return res.rows;
  }

  async countByCustomer(customerId: string): Promise<number> {
    const res = await this.db.query<{ n: string }>("SELECT count(*) AS n FROM orders WHERE customer_id = $1", [
      customerId,
    ]);
    return Number(res.rows[0]?.n ?? 0);
  }
}
