import type { Db } from "../db.js";
import type { Priority, Ticket } from "../types.js";

export interface SlaPolicy {
  priority: Priority;
  resolveWithinMinutes: number;
}

export type BreachHandler = (ticketId: string) => void;

/** Fires `onBreach` once per ticket when it is still unresolved at its SLA deadline. */
export class BreachWatcher {
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly db: Db,
    private readonly onBreach: BreachHandler,
    private readonly now: () => number = Date.now,
  ) {}

  private async policyFor(priority: Priority): Promise<SlaPolicy> {
    const res = await this.db.query<{ priority: Priority; resolve_within_minutes: number }>(
      "SELECT priority, resolve_within_minutes FROM sla_policies WHERE priority = $1",
      [priority],
    );
    const row = res.rows[0];
    if (!row) throw new Error(`no SLA policy for ${priority}`);
    return { priority: row.priority, resolveWithinMinutes: row.resolve_within_minutes };
  }

  /** Called from both the ticket-created and the ticket-assigned event handlers. */
  async watch(ticket: Ticket): Promise<void> {
    if (this.timers.has(ticket.id)) return;
    const policy = await this.policyFor(ticket.priority);
    const dueAt = ticket.createdAt.getTime() + policy.resolveWithinMinutes * 60_000;
    const timer = setTimeout(
      () => {
        this.timers.delete(ticket.id);
        this.onBreach(ticket.id);
      },
      Math.max(0, dueAt - this.now()),
    );
    this.timers.set(ticket.id, timer);
  }

  unwatch(ticketId: string): void {
    const timer = this.timers.get(ticketId);
    if (!timer) return;
    clearTimeout(timer);
    this.timers.delete(ticketId);
  }

  stop(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}
