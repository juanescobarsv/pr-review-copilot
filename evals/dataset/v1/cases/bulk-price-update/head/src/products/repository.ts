import type { Db } from "../db.js";
import type { Product } from "../types.js";

export interface PriceChange {
  id: string;
  priceCents: number;
}

export class ProductRepository {
  constructor(private readonly db: Db) {}

  async findById(id: string): Promise<Product | null> {
    const res = await this.db.query<Product>(
      "SELECT id, name, price_cents AS \"priceCents\", stock FROM products WHERE id = $1",
      [id],
    );
    return res.rows[0] ?? null;
  }

  /** Applies every change in one statement and returns the ids that matched a product. */
  async updatePrices(changes: PriceChange[]): Promise<string[]> {
    const res = await this.db.query<{ id: string }>(
      "UPDATE products AS p SET price_cents = c.price_cents FROM unnest($1::text[], $2::integer[]) AS c(id, price_cents) WHERE p.id = c.id RETURNING p.id",
      [changes.map((c) => c.id), changes.map((c) => c.priceCents)],
    );
    return res.rows.map((r) => r.id);
  }
}
