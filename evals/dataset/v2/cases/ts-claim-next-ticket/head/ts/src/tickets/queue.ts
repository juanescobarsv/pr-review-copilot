import { assertStaff, type Actor } from "../auth.js";
import type { Db } from "../db.js";
import type { Ticket } from "../types.js";
import type { TicketRepository } from "./repository.js";

export class TicketQueue {
  constructor(
    private readonly db: Db,
    private readonly tickets: TicketRepository,
  ) {}

  /**
   * Gives the calling agent the next unassigned open ticket: urgent first, then oldest first.
   * Returns null when the queue is empty.
   */
  async claimNext(agent: Actor): Promise<Ticket | null> {
    assertStaff(agent);
    const claimedId = await this.db.transaction(async (tx) => {
      const next = await tx.query<{ id: string }>(
        `SELECT id FROM tickets
         WHERE status = 'open' AND assignee_id IS NULL
         ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                  created_at
         LIMIT 1`,
      );
      const id = next.rows[0]?.id;
      if (!id) return null;
      await tx.query("UPDATE tickets SET assignee_id = $2, updated_at = now() WHERE id = $1", [
        id,
        agent.id,
      ]);
      return id;
    });
    return claimedId ? this.tickets.findById(claimedId) : null;
  }

  /** Tickets currently assigned to one agent, oldest first. */
  async assignedTo(agent: Actor): Promise<Ticket[]> {
    assertStaff(agent);
    const res = await this.db.query<{ id: string }>(
      "SELECT id FROM tickets WHERE assignee_id = $1 AND status <> 'closed' ORDER BY created_at",
      [agent.id],
    );
    const found = await Promise.all(res.rows.map((row) => this.tickets.findById(row.id)));
    return found.filter((t): t is Ticket => t !== null);
  }
}
