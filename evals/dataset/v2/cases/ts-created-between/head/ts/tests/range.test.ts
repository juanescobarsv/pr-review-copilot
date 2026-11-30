import { describe, expect, it } from "vitest";
import type { Actor } from "../src/auth.js";
import type { Db } from "../src/db.js";
import { CreatedRangeReport } from "../src/reports/range.js";

const requester: Actor = { id: "u-1", role: "requester" };
const agent: Actor = { id: "a-1", role: "agent" };

const db: Db = {
  query: async () => ({ rows: [], rowCount: 0 }),
  transaction: async (fn) => fn(db),
};

describe("CreatedRangeReport", () => {
  it("is staff only", async () => {
    await expect(
      new CreatedRangeReport(db).list(requester, "2026-06-01", "2026-06-30"),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("rejects a malformed date", async () => {
    await expect(
      new CreatedRangeReport(db).list(agent, "June 1", "2026-06-30"),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects an inverted range", async () => {
    await expect(
      new CreatedRangeReport(db).list(agent, "2026-06-30", "2026-06-01"),
    ).rejects.toMatchObject({ status: 400 });
  });
});
