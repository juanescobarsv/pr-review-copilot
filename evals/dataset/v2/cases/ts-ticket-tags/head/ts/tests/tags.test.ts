import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import type { Db } from "../src/db.js";
import { MAX_TAGS, normalizeTags, TagService } from "../src/tickets/tags.js";
import type { TicketService } from "../src/tickets/service.js";

const requester: Actor = { id: "u-1", role: "requester" };
const agent: Actor = { id: "a-1", role: "agent" };

describe("normalizeTags", () => {
  it("lowercases, trims and de-duplicates", () => {
    expect(normalizeTags([" Billing ", "billing", "refund"])).toEqual(["billing", "refund"]);
  });

  it("rejects characters outside the allowed set", () => {
    expect(() => normalizeTags(["x'; DROP TABLE tickets;--"])).toThrow();
  });

  it("rejects more than MAX_TAGS distinct tags", () => {
    const many = Array.from({ length: MAX_TAGS + 1 }, (_, i) => `t${i}`);
    expect(() => normalizeTags(many)).toThrow();
  });

  it("rejects a non-array", () => {
    expect(() => normalizeTags("billing")).toThrow();
  });
});

describe("TagService.findByTags", () => {
  it("passes tags as bound parameters, one placeholder each", async () => {
    const calls: Array<{ sql: string; params: unknown[] }> = [];
    const db: Db = {
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params: params ?? [] });
        return { rows: [], rowCount: 0 };
      },
      transaction: async (fn) => fn(db),
    };
    const svc = new TagService(db, {} as TicketService);
    await svc.findByTags(agent, ["billing", "refund"]);
    expect(calls[0]?.sql).toContain("ARRAY[$1, $2]::text[]");
    expect(calls[0]?.params).toEqual(["billing", "refund"]);
  });

  it("is staff only", async () => {
    const db = {} as Db;
    await expect(new TagService(db, {} as TicketService).findByTags(requester, [])).rejects.toMatchObject({
      status: 403,
    });
  });

  it("returns nothing for an empty tag list without querying", async () => {
    const db = {} as Db;
    await expect(new TagService(db, {} as TicketService).findByTags(agent, [])).resolves.toEqual([]);
  });
});
