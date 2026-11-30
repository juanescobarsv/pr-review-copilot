import type { Actor } from "../auth.js";
import { HttpError } from "../http.js";
import type { NoteRepository } from "../notes/repository.js";
import type { TicketRepository } from "../tickets/repository.js";
import type { Note, Ticket } from "../types.js";

function formatNote(note: Note): string {
  const visibility = note.internal ? " (internal)" : "";
  return `[${note.createdAt.toISOString()}] ${note.authorId}${visibility}\n${note.body}\n`;
}

export function renderTranscript(ticket: Ticket, notes: Note[]): string {
  const header = [
    `# ${ticket.title}`,
    `Ticket ${ticket.id} | ${ticket.status} | ${ticket.priority}`,
    `Opened ${ticket.createdAt.toISOString()} by ${ticket.requesterId}`,
    "",
    ticket.body,
    "",
    "## Conversation",
    "",
  ];
  return [...header, ...notes.map(formatNote)].join("\n");
}

export class TranscriptService {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly notes: NoteRepository,
  ) {}

  /** Plain-text transcript a requester can forward or an agent can attach to an escalation. */
  async build(actor: Actor, ticketId: string): Promise<string> {
    const ticket = await this.tickets.findById(ticketId);
    if (!ticket) throw new HttpError(404, "ticket not found");
    const notes = await this.notes.listByTicket(ticketId, true);
    return renderTranscript(ticket, notes);
  }
}
