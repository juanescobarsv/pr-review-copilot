import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import type { NoteRepository } from "../src/notes/repository.js";
import { TicketSummaryService } from "../src/tickets/summary.js";
import type { TicketService } from "../src/tickets/service.js";
import type { Note, Ticket } from "../src/types.js";

const requester: Actor = { id: "u-1", role: "requester" };

const ticket = { id: "t-1", title: "Refund", status: "open", priority: "normal" } as Ticket;

describe("TicketSummaryService.list", () => {
  it("counts notes and reports the latest timestamp", async () => {
    const notes = [
      { createdAt: new Date("2026-05-01T10:00:00Z") },
      { createdAt: new Date("2026-05-02T10:00:00Z") },
    ] as Note[];
    const svc = new TicketSummaryService(
      { list: async () => [ticket] } as unknown as TicketService,
      { listByTicket: async () => notes } as unknown as NoteRepository,
    );
    const [row] = await svc.list(requester, { page: 1, pageSize: 20 });
    expect(row).toMatchObject({ id: "t-1", noteCount: 2 });
    expect(row?.lastNoteAt?.toISOString()).toBe("2026-05-02T10:00:00.000Z");
  });

  it("reports null when a ticket has no notes", async () => {
    const svc = new TicketSummaryService(
      { list: async () => [ticket] } as unknown as TicketService,
      { listByTicket: async () => [] } as unknown as NoteRepository,
    );
    const [row] = await svc.list(requester, { page: 1, pageSize: 20 });
    expect(row).toMatchObject({ noteCount: 0, lastNoteAt: null });
  });
});
