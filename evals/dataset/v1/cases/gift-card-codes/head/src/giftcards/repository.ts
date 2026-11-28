import type { Db } from "../db.js";

export interface GiftCard {
  code: string;
  balanceCents: number;
}

export class GiftCardRepository {
  constructor(private readonly db: Db) {}

  async create(card: GiftCard): Promise<void> {
    await this.db.query("INSERT INTO gift_cards (code, balance_cents) VALUES ($1, $2)", [
      card.code,
      card.balanceCents,
    ]);
  }

  async findByCode(code: string): Promise<GiftCard | null> {
    const res = await this.db.query<GiftCard>(
      "SELECT code, balance_cents AS \"balanceCents\" FROM gift_cards WHERE code = $1",
      [code],
    );
    return res.rows[0] ?? null;
  }

  async setBalance(code: string, balanceCents: number): Promise<void> {
    await this.db.query("UPDATE gift_cards SET balance_cents = $2 WHERE code = $1", [
      code,
      balanceCents,
    ]);
  }
}
