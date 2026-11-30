import { isStaff, type Actor } from "../auth.js";
import type { Db } from "../db.js";
import { HttpError } from "../http.js";

export interface SearchHit {
  noteId: string;
  ticketId: string;
  snippet: string;
}

interface SearchRow {
  id: string;
  ticket_id: string;
  body: string;
  internal: boolean;
  requester_id: string;
}

const SNIPPET_LENGTH = 160;

export class NoteSearch {
  constructor(private readonly db: Db) {}

  /** Case-insensitive substring search over the notes the actor is allowed to read. */
  async search(actor: Actor, query: string): Promise<SearchHit[]> {
    const needle = query.trim().toLowerCase();
    if (needle.length < 3) throw new HttpError(400, "query must be at least 3 characters");

    const res = await this.db.query<SearchRow>(
      `SELECT n.id, n.ticket_id, n.body, n.internal, t.requester_id
       FROM notes n
       JOIN tickets t ON t.id = n.ticket_id
       ORDER BY n.created_at DESC`,
    );

    return res.rows
      .filter((row) => isStaff(actor) || (row.requester_id === actor.id && !row.internal))
      .filter((row) => row.body.toLowerCase().includes(needle))
      .slice(0, 50)
      .map((row) => ({
        noteId: row.id,
        ticketId: row.ticket_id,
        snippet: row.body.slice(0, SNIPPET_LENGTH),
      }));
  }
}
