export type TicketStatus = "open" | "pending" | "resolved" | "closed";
export type Priority = "low" | "normal" | "high" | "urgent";

export const PRIORITIES: readonly Priority[] = ["low", "normal", "high", "urgent"];

export interface Ticket {
  id: string;
  title: string;
  body: string;
  status: TicketStatus;
  priority: Priority;
  requesterId: string;
  assigneeId: string | null;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
}

export interface Note {
  id: string;
  ticketId: string;
  authorId: string;
  body: string;
  internal: boolean;
  createdAt: Date;
}
