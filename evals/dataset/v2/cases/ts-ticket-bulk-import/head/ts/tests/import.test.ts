import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import { importTickets } from "../src/tickets/import.js";
import type { TicketRepository } from "../src/tickets/repository.js";

const requester: Actor = { id: "u-1", role: "requester" };
const admin: Actor = { id: "a-1", role: "admin" };

function repo() {
  const inserted: Array<{ priority: string; title: string }> = [];
  const tickets = {
    insert: async (t: { priority: string; title: string }) => {
      inserted.push(t);
      return t;
    },
  } as unknown as TicketRepository;
  return { tickets, inserted };
}

describe("importTickets", () => {
  it("is staff only", async () => {
    const { tickets } = repo();
    await expect(importTickets(requester, tickets, [])).rejects.toMatchObject({ status: 403 });
  });

  it("falls back to normal priority for unknown values", async () => {
    const { tickets, inserted } = repo();
    await importTickets(admin, tickets, [
      { requesterId: "u-1", title: "  Old ticket ", body: "text", priority: "critical" },
    ]);
    expect(inserted[0]).toMatchObject({ priority: "normal", title: "Old ticket" });
  });

  it("rejects an oversized batch", async () => {
    const { tickets } = repo();
    const rows = Array.from({ length: 501 }, () => ({ requesterId: "u", title: "t", body: "b" }));
    await expect(importTickets(admin, tickets, rows)).rejects.toMatchObject({ status: 413 });
  });
});
