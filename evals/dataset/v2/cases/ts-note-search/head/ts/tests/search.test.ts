import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import type { Db } from "../src/db.js";
import { NoteSearch } from "../src/notes/search.js";

const requester: Actor = { id: "u-1", role: "requester" };
const agent: Actor = { id: "a-1", role: "agent" };

const rows = [
  { id: "n-1", ticket_id: "t-1", body: "Refund issued today", internal: false, requester_id: "u-1" },
  { id: "n-2", ticket_id: "t-1", body: "Refund looks fraudulent", internal: true, requester_id: "u-1" },
  { id: "n-3", ticket_id: "t-2", body: "Refund pending", internal: false, requester_id: "u-2" },
];

const db: Db = {
  query: async () => ({ rows: rows as never[], rowCount: rows.length }),
  transaction: async (fn) => fn(db),
};

describe("NoteSearch", () => {
  it("rejects very short queries", async () => {
    await expect(new NoteSearch(db).search(requester, "re")).rejects.toMatchObject({ status: 400 });
  });

  it("limits a requester to public notes on their own tickets", async () => {
    const hits = await new NoteSearch(db).search(requester, "refund");
    expect(hits.map((h) => h.noteId)).toEqual(["n-1"]);
  });

  it("lets an agent search everything", async () => {
    const hits = await new NoteSearch(db).search(agent, "refund");
    expect(hits).toHaveLength(3);
  });
});
