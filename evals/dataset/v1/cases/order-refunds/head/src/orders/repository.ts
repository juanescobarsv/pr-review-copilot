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

  async findById(id: string): Promise<Order | null> {
    const res = await this.db.query<Order>(
      "SELECT id, customer_id AS \"customerId\", items, total_cents AS \"totalCents\", created_at AS \"createdAt\" FROM orders WHERE id = $1",
      [id],
    );
    return res.rows[0] ?? null;
  }

  async listByCustomer(customerId: string, limit = 20): Promise<Order[]> {
    const res = await this.db.query<Order>(
      "SELECT id, customer_id AS \"customerId\", items, total_cents AS \"totalCents\", created_at AS \"createdAt\" FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT $2",
      [customerId, limit],
    );
    return res.rows;
  }
}
