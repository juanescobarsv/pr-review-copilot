import type { Db } from "../db.js";
import type { Product } from "../types.js";

export interface ProductSearch {
  /** Case-insensitive substring of the product name. */
  query?: string;
  /** Public sort key: name, price or stock. */
  sort: string;
  direction: "asc" | "desc";
  limit: number;
}

/** Public sort keys mapped to columns; other keys are used as column names. */
const SORT_COLUMNS: Record<string, string> = {
  name: "name",
  price: "price_cents",
  stock: "stock",
};

export class ProductRepository {
  constructor(private readonly db: Db) {}

  async findById(id: string): Promise<Product | null> {
    const res = await this.db.query<Product>(
      "SELECT id, name, price_cents AS \"priceCents\", stock FROM products WHERE id = $1",
      [id],
    );
    return res.rows[0] ?? null;
  }

  async search(params: ProductSearch): Promise<Product[]> {
    const args: unknown[] = [];
    let where = "";
    if (params.query) {
      args.push(`%${params.query}%`);
      where = `WHERE name ILIKE $${args.length}`;
    }
    args.push(params.limit);
    const column = SORT_COLUMNS[params.sort] ?? params.sort;
    const res = await this.db.query<Product>(
      `SELECT id, name, price_cents AS "priceCents", stock FROM products ${where} ORDER BY ${column} ${params.direction} LIMIT $${args.length}`,
      args,
    );
    return res.rows;
  }
}
