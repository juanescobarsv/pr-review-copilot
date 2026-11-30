import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import type { NoteService } from "../src/notes/service.js";
import { renderReply, findReply } from "../src/replies/canned.js";
import { bulkReply } from "../src/replies/bulk.js";

const requester: Actor = { id: "u-1", role: "requester" };
const agent: Actor = { id: "a-1", role: "agent" };

function notes(sentTo: string[]): NoteService {
  return {
    add: async (_actor: Actor, ticketId: string) => {
      sentTo.push(ticketId);
    },
  } as unknown as NoteService;
}

describe("renderReply", () => {
  it("fills in the customer name everywhere", () => {
    const reply = findReply("refund-started")!;
    expect(renderReply(reply, "Sam")).toContain("Hi Sam,");
  });
});

describe("bulkReply", () => {
  it("is staff only", async () => {
    await expect(bulkReply(requester, notes([]), "refund-started", [], "Sam")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("rejects an unknown saved reply", async () => {
    await expect(bulkReply(agent, notes([]), "nope", ["t-1"], "Sam")).rejects.toMatchObject({
      status: 404,
    });
  });

  it("replies on the tickets it is given", async () => {
    const sentTo: string[] = [];
    const ids = Array.from({ length: 120 }, (_, i) => `t-${i}`);
    await bulkReply(agent, notes(sentTo), "refund-started", ids, "Sam");
    expect(sentTo).toContain("t-0");
    expect(sentTo).toContain("t-99");
  });

  it("rejects more than 500 tickets", async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `t-${i}`);
    await expect(bulkReply(agent, notes([]), "refund-started", ids, "Sam")).rejects.toMatchObject({
      status: 413,
    });
  });
});
