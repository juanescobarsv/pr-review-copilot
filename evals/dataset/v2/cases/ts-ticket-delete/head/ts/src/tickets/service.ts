import { randomUUID } from "node:crypto";
import { assertStaff, canViewTicket, isStaff, type Actor } from "../auth.js";
import { HttpError } from "../http.js";
import { PRIORITIES, type Priority, type Ticket, type TicketStatus } from "../types.js";
import type { TicketRepository } from "./repository.js";

const MAX_PAGE_SIZE = 100;

const TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  open: ["pending", "resolved"],
  pending: ["open", "resolved"],
  resolved: ["open", "closed"],
  closed: [],
};

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export interface CreateTicketInput {
  title: string;
  body: string;
  priority?: Priority;
}

export interface Page {
  page: number;
  pageSize: number;
}

export class TicketService {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(actor: Actor, input: CreateTicketInput): Promise<Ticket> {
    const title = input.title.trim();
    if (title.length === 0 || title.length > 200) {
      throw new HttpError(400, "title must be 1-200 characters");
    }
    if (input.body.trim().length === 0) throw new HttpError(400, "body is required");
    const priority = input.priority ?? "normal";
    if (!PRIORITIES.includes(priority)) throw new HttpError(400, "unknown priority");
    return this.tickets.insert({
      id: randomUUID(),
      title,
      body: input.body,
      priority,
      requesterId: actor.id,
    });
  }

  async get(actor: Actor, id: string): Promise<Ticket> {
    const ticket = await this.tickets.findById(id);
    // Same answer for "missing" and "not yours" so ids cannot be probed.
    if (!ticket || !canViewTicket(actor, ticket)) throw new HttpError(404, "ticket not found");
    return ticket;
  }

  /** Requesters list their own tickets; staff list the open queue. */
  async list(actor: Actor, { page, pageSize }: Page): Promise<Ticket[]> {
    if (!Number.isInteger(page) || page < 1) throw new HttpError(400, "page must be >= 1");
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
      throw new HttpError(400, `pageSize must be 1-${MAX_PAGE_SIZE}`);
    }
    const offset = (page - 1) * pageSize;
    return isStaff(actor)
      ? this.tickets.listByStatus("open", pageSize, offset)
      : this.tickets.listByRequester(actor.id, pageSize, offset);
  }

  async assign(actor: Actor, id: string, assigneeId: string | null): Promise<void> {
    assertStaff(actor);
    await this.get(actor, id);
    await this.tickets.setAssignee(id, assigneeId);
  }

  /** Hard-deletes a ticket and, through the foreign key, its notes. Used to purge spam. */
  async remove(actor: Actor, id: string): Promise<void> {
    const deleted = await this.tickets.remove(id);
    if (!deleted) throw new HttpError(404, "ticket not found");
  }

  async changeStatus(actor: Actor, id: string, status: TicketStatus): Promise<void> {
    const ticket = await this.get(actor, id);
    if (!isStaff(actor) && status !== "closed") {
      throw new HttpError(403, "requesters can only close their own tickets");
    }
    if (!canTransition(ticket.status, status)) {
      throw new HttpError(409, `cannot move a ${ticket.status} ticket to ${status}`);
    }
    const resolvedAt = status === "resolved" ? this.now() : null;
    await this.tickets.setStatus(id, status, resolvedAt);
  }
}
