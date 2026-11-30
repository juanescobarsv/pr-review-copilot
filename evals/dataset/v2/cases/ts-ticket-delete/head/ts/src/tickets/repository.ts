import type { Db } from "../db.js";
import type { Priority, Ticket, TicketStatus } from "../types.js";

interface TicketRow {
  id: string;
  title: string;
  body: string;
  status: TicketStatus;
  priority: Priority;
  requester_id: string;
  assignee_id: string | null;
  created_at: Date;
  updated_at: Date;
  resolved_at: Date | null;
}

const COLUMNS =
  "id, title, body, status, priority, requester_id, assignee_id, created_at, updated_at, resolved_at";

function toTicket(row: TicketRow): Ticket {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    status: row.status,
    priority: row.priority,
    requesterId: row.requester_id,
    assigneeId: row.assignee_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
  };
}

export type NewTicket = Pick<Ticket, "id" | "title" | "body" | "priority" | "requesterId">;

export class TicketRepository {
  constructor(private readonly db: Db) {}

  async insert(t: NewTicket): Promise<Ticket> {
    const res = await this.db.query<TicketRow>(
      `INSERT INTO tickets (id, title, body, priority, requester_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${COLUMNS}`,
      [t.id, t.title, t.body, t.priority, t.requesterId],
    );
    return toTicket(res.rows[0]!);
  }

  async findById(id: string): Promise<Ticket | null> {
    const res = await this.db.query<TicketRow>(`SELECT ${COLUMNS} FROM tickets WHERE id = $1`, [
      id,
    ]);
    return res.rows[0] ? toTicket(res.rows[0]) : null;
  }

  async listByRequester(requesterId: string, limit: number, offset: number): Promise<Ticket[]> {
    const res = await this.db.query<TicketRow>(
      `SELECT ${COLUMNS} FROM tickets
       WHERE requester_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [requesterId, limit, offset],
    );
    return res.rows.map(toTicket);
  }

  async listByStatus(status: TicketStatus, limit: number, offset: number): Promise<Ticket[]> {
    const res = await this.db.query<TicketRow>(
      `SELECT ${COLUMNS} FROM tickets
       WHERE status = $1
       ORDER BY created_at
       LIMIT $2 OFFSET $3`,
      [status, limit, offset],
    );
    return res.rows.map(toTicket);
  }

  async setAssignee(id: string, assigneeId: string | null): Promise<void> {
    await this.db.query("UPDATE tickets SET assignee_id = $2, updated_at = now() WHERE id = $1", [
      id,
      assigneeId,
    ]);
  }

  async remove(id: string): Promise<boolean> {
    const res = await this.db.query("DELETE FROM tickets WHERE id = $1", [id]);
    return res.rowCount > 0;
  }

  async setStatus(id: string, status: TicketStatus, resolvedAt: Date | null): Promise<void> {
    await this.db.query(
      "UPDATE tickets SET status = $2, resolved_at = $3, updated_at = now() WHERE id = $1",
      [id, status, resolvedAt],
    );
  }
}
