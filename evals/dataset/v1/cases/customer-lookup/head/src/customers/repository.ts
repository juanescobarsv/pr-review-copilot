import type { Db } from "../db.js";

export interface CustomerSummary {
  id: string;
  email: string;
  name: string;
}

export class CustomerRepository {
  constructor(private readonly db: Db) {}

  /** Support staff look customers up by the email they wrote in. */
  async findByEmail(email: string): Promise<CustomerSummary | null> {
    const res = await this.db.query<CustomerSummary>(
      `SELECT id, email, name FROM customers WHERE lower(email) = lower('${email}') LIMIT 1`,
    );
    return res.rows[0] ?? null;
  }
}
