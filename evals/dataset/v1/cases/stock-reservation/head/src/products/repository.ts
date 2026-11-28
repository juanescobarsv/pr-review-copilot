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

  async setStock(id: string, stock: number): Promise<void> {
    await this.db.query("UPDATE products SET stock = $2 WHERE id = $1", [id, stock]);
  }
}
