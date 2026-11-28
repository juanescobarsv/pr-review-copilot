import type { Db } from "../db.js";
import type { Product } from "../types.js";

export class ProductRepository {
  constructor(private readonly db: Db) {}

  async findById(id: string): Promise<Product | null> {
    const res = await this.db.query<Product>(
      "SELECT id, name, price_cents AS \"priceCents\", stock FROM products WHERE id = $1",
      [id],
    );
    return res.rows[0] ?? null;
  }

  /** Products at or below `threshold` units, lowest stock first. */
  async listLowStock(threshold: number, limit = 50): Promise<Product[]> {
    const res = await this.db.query<Product>(
      "SELECT id, name, price_cents AS \"priceCents\", stock FROM products WHERE stock <= $1 ORDER BY stock ASC, id ASC LIMIT $2",
      [threshold, limit],
    );
    return res.rows;
  }
}
