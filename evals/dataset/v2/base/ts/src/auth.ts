import { HttpError } from "./http.js";
import type { Ticket } from "./types.js";

export type Role = "requester" | "agent" | "admin";

export interface Actor {
  id: string;
  role: Role;
}

export function isStaff(actor: Actor): boolean {
  return actor.role === "agent" || actor.role === "admin";
}

export function assertStaff(actor: Actor): void {
  if (!isStaff(actor)) throw new HttpError(403, "agents only");
}

/** Requesters see their own tickets; staff see all of them. */
export function canViewTicket(actor: Actor, ticket: Pick<Ticket, "requesterId">): boolean {
  return isStaff(actor) || ticket.requesterId === actor.id;
}
