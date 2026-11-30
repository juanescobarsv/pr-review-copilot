import { assertStaff, type Actor } from "../auth.js";
import type { Db } from "../db.js";
import { HttpError } from "../http.js";

export interface RangeRow {
  id: string;
  title: string;
  createdAt: Date;
}

const MAX_ROWS = 1_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(label: string, value: string): Date {
  if (!DATE_ONLY.test(value)) throw new HttpError(400, `${label} must be YYYY-MM-DD`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `${label} is not a real date`);
  return date;
}

export class CreatedRangeReport {
  constructor(private readonly db: Db) {}

  /** Tickets created from `from` to `to`, both given as UTC calendar days and both inclusive. */
  async list(actor: Actor, from: string, to: string): Promise<RangeRow[]> {
    assertStaff(actor);
    const start = parseDay("from", from);
    const end = parseDay("to", to);
    if (end < start) throw new HttpError(400, "to must not be before from");
    const res = await this.db.query<{ id: string; title: string; created_at: Date }>(
      `SELECT id, title, created_at FROM tickets
       WHERE created_at >= $1 AND created_at <= $2
       ORDER BY created_at
       LIMIT ${MAX_ROWS}`,
      [start, end],
    );
    return res.rows.map((r) => ({ id: r.id, title: r.title, createdAt: r.created_at }));
  }
}
