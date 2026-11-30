import { randomUUID } from "node:crypto";
import { assertStaff, isStaff, type Actor } from "../auth.js";
import { HttpError } from "../http.js";
import type { TicketService } from "../tickets/service.js";
import type { Note } from "../types.js";
import type { Mailer, WatcherDirectory } from "./notifier.js";
import type { NoteRepository } from "./repository.js";

const MAX_NOTE_LENGTH = 10_000;

export class NoteService {
  constructor(
    private readonly notes: NoteRepository,
    private readonly tickets: TicketService,
    private readonly watchers: WatcherDirectory,
    private readonly mailer: Mailer,
  ) {}

  async add(actor: Actor, ticketId: string, body: string, internal = false): Promise<Note> {
    // `get` enforces that the actor may see the ticket at all.
    const ticket = await this.tickets.get(actor, ticketId);
    if (internal) assertStaff(actor);
    const text = body.trim();
    if (text.length === 0 || text.length > MAX_NOTE_LENGTH) {
      throw new HttpError(400, `note must be 1-${MAX_NOTE_LENGTH} characters`);
    }
    const note = await this.notes.insert({
      id: randomUUID(),
      ticketId,
      authorId: actor.id,
      body: text,
      internal,
    });
    if (!internal) {
      const recipients = await this.watchers.emailsFor(ticketId, actor.id);
      await Promise.all(
        recipients.map((to) => this.mailer.send(to, `New reply on: ${ticket.title}`, text)),
      );
    }
    return note;
  }

  async list(actor: Actor, ticketId: string): Promise<Note[]> {
    await this.tickets.get(actor, ticketId);
    return this.notes.listByTicket(ticketId, isStaff(actor));
  }
}
