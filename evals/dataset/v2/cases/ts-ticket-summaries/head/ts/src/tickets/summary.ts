import { isStaff, type Actor } from "../auth.js";
import type { NoteRepository } from "../notes/repository.js";
import type { Priority, TicketStatus } from "../types.js";
import type { Page, TicketService } from "./service.js";

export interface TicketSummary {
  id: string;
  title: string;
  status: TicketStatus;
  priority: Priority;
  noteCount: number;
  lastNoteAt: Date | null;
}

export class TicketSummaryService {
  constructor(
    private readonly tickets: TicketService,
    private readonly notes: NoteRepository,
  ) {}

  /** One row per ticket on the page, with how many notes it has and when the last one landed. */
  async list(actor: Actor, page: Page): Promise<TicketSummary[]> {
    const tickets = await this.tickets.list(actor, page);
    const includeInternal = isStaff(actor);
    return Promise.all(
      tickets.map(async (ticket) => {
        const notes = await this.notes.listByTicket(ticket.id, includeInternal);
        const last = notes[notes.length - 1];
        return {
          id: ticket.id,
          title: ticket.title,
          status: ticket.status,
          priority: ticket.priority,
          noteCount: notes.length,
          lastNoteAt: last ? last.createdAt : null,
        };
      }),
    );
  }
}
