import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import { NoteService } from "../src/notes/service.js";
import type { NoteRepository } from "../src/notes/repository.js";
import type { TicketService } from "../src/tickets/service.js";

const requester: Actor = { id: "u-1", role: "requester" };
const agent: Actor = { id: "a-1", role: "agent" };

function service() {
  const inserted: unknown[] = [];
  const notes = {
    insert: async (n: unknown) => {
      inserted.push(n);
      return n;
    },
    listByTicket: async () => [],
  } as unknown as NoteRepository;
  const tickets = { get: async () => ({ id: "t-1", title: "Ticket" }) } as unknown as TicketService;
  const watchers = { emailsFor: async () => [] };
  const mailer = { send: async () => undefined };
  return { svc: new NoteService(notes, tickets, watchers, mailer), inserted };
}

describe("NoteService.add", () => {
  it("trims the body before saving", async () => {
    const { svc, inserted } = service();
    await svc.add(requester, "t-1", "  hello  ");
    expect(inserted[0]).toMatchObject({ body: "hello", internal: false });
  });

  it("keeps internal notes for staff only", async () => {
    const { svc } = service();
    await expect(svc.add(requester, "t-1", "psst", true)).rejects.toMatchObject({ status: 403 });
    await expect(svc.add(agent, "t-1", "psst", true)).resolves.toBeDefined();
  });

  it("rejects an empty note", async () => {
    const { svc } = service();
    await expect(svc.add(requester, "t-1", "   ")).rejects.toMatchObject({ status: 400 });
  });
});
