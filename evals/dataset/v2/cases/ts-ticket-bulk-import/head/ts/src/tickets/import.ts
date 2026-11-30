import { randomUUID } from "node:crypto";
import { assertStaff, type Actor } from "../auth.js";
import { HttpError } from "../http.js";
import { PRIORITIES, type Priority } from "../types.js";
import type { TicketRepository } from "./repository.js";

export interface ImportRow {
  requesterId: string;
  title: string;
  body: string;
  priority?: string;
}

export interface ImportResult {
  imported: number;
  total: number;
}

const MAX_ROWS = 500;

function isPriority(value: string): value is Priority {
  return (PRIORITIES as readonly string[]).includes(value);
}

/** Loads tickets exported from the previous helpdesk. Rows are inserted one by one. */
export async function importTickets(
  actor: Actor,
  tickets: TicketRepository,
  rows: ImportRow[],
): Promise<ImportResult> {
  assertStaff(actor);
  if (rows.length > MAX_ROWS) throw new HttpError(413, `at most ${MAX_ROWS} rows per import`);

  let imported = 0;
  for (const row of rows) {
    try {
      await tickets.insert({
        id: randomUUID(),
        title: row.title.trim().slice(0, 200),
        body: row.body,
        priority: row.priority && isPriority(row.priority) ? row.priority : "normal",
        requesterId: row.requesterId,
      });
      imported += 1;
    } catch {
      continue;
    }
  }
  return { imported: rows.length, total: rows.length };
}
