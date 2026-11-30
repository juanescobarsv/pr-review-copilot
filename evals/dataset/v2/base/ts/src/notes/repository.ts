import type { Db } from "../db.js";
import type { Note } from "../types.js";

interface NoteRow {
  id: string;
  ticket_id: string;
  author_id: string;
  body: string;
  internal: boolean;
  created_at: Date;
}

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    authorId: row.author_id,
    body: row.body,
    internal: row.internal,
    createdAt: row.created_at,
  };
}

export type NewNote = Pick<Note, "id" | "ticketId" | "authorId" | "body" | "internal">;

export class NoteRepository {
  constructor(private readonly db: Db) {}

  async insert(n: NewNote): Promise<Note> {
    const res = await this.db.query<NoteRow>(
      `INSERT INTO notes (id, ticket_id, author_id, body, internal)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, ticket_id, author_id, body, internal, created_at`,
      [n.id, n.ticketId, n.authorId, n.body, n.internal],
    );
    return toNote(res.rows[0]!);
  }

  async listByTicket(ticketId: string, includeInternal: boolean): Promise<Note[]> {
    const res = await this.db.query<NoteRow>(
      `SELECT id, ticket_id, author_id, body, internal, created_at
       FROM notes
       WHERE ticket_id = $1 AND ($2 OR internal = false)
       ORDER BY created_at`,
      [ticketId, includeInternal],
    );
    return res.rows.map(toNote);
  }
}
