import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import type { Db } from "../src/db.js";
import { TicketQueue } from "../src/tickets/queue.js";
import type { TicketRepository } from "../src/tickets/repository.js";

const requester: Actor = { id: "u-1", role: "requester" };
const agent: Actor = { id: "a-1", role: "agent" };

function fakeDb(ids: string[]): { db: Db; updates: unknown[][] } {
  const updates: unknown[][] = [];
  const db: Db = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.startsWith("UPDATE")) {
        updates.push(params ?? []);
        return { rows: [], rowCount: 1 };
      }
      return { rows: ids.map((id) => ({ id })) as never[], rowCount: ids.length };
    },
    transaction: async (fn) => fn(db),
  };
  return { db, updates };
}

describe("TicketQueue.claimNext", () => {
  it("refuses requesters", async () => {
    const { db } = fakeDb([]);
    const queue = new TicketQueue(db, {} as TicketRepository);
    await expect(queue.claimNext(requester)).rejects.toMatchObject({ status: 403 });
  });

  it("returns null on an empty queue", async () => {
    const { db, updates } = fakeDb([]);
    const queue = new TicketQueue(db, {} as TicketRepository);
    await expect(queue.claimNext(agent)).resolves.toBeNull();
    expect(updates).toHaveLength(0);
  });

  it("assigns the first ticket to the agent", async () => {
    const { db, updates } = fakeDb(["t-9"]);
    const repo = { findById: async (id: string) => ({ id }) } as unknown as TicketRepository;
    const queue = new TicketQueue(db, repo);
    await expect(queue.claimNext(agent)).resolves.toMatchObject({ id: "t-9" });
    expect(updates[0]).toEqual(["t-9", "a-1"]);
  });
});
