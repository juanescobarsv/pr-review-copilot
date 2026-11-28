import { eq } from "drizzle-orm";
import { RunDetail, RunSummary, type RunEvent } from "@prc/shared";
import { expect, it } from "vitest";
import type { Db } from "@/db/client";
import { reviewRuns } from "@/db/schema";
import { describeDb, withTestDb } from "@/db/test-db";
import {
  CANCELLED_MESSAGE,
  createRun,
  getRunDetail,
  getRunSummary,
  listRuns,
  withRecording,
} from "./store";
import { collect, couponEvents, from } from "./testing";

const input = {
  prUrl: "https://github.com/acme/shop/pull/7",
  owner: "acme",
  repo: "shop",
  prNumber: 7,
  source: "recorded",
  engine: "replay",
  model: "claude-haiku-5-5",
  reservedUsd: 0.75,
  budgetDay: "2026-11-27",
} as const;

describeDb("run store", () => {
  it("createRun inserts a running row with its reservation", async () => {
    await withTestDb(async (db) => {
      const id = await createRun(input, db as unknown as Db);
      const [row] = await db.select().from(reviewRuns).where(eq(reviewRuns.id, id));
      expect(row).toMatchObject({
        status: "running",
        reservedUsd: "0.750000",
        budgetDay: "2026-11-27",
      });
      expect((await getRunSummary(id, db as unknown as Db))?.status).toBe("running");
    });
  });

  it("persists the coupon recording on the terminal event, with wall-clock latency", async () => {
    await withTestDb(async (rawDb) => {
      const db = rawDb as unknown as Db;
      const id = await createRun(input, db);
      const events = couponEvents(id);
      let clock = 1_000_000;
      const now = () => (clock += 50);
      const out = await collect(withRecording(from(events), id, { db, now }));
      expect(out).toEqual(events);

      const detail = await getRunDetail(id, db);
      expect(RunDetail.safeParse(detail).success).toBe(true);
      const finished = events.at(-1) as Extract<RunEvent, { type: "run.finished" }>;
      const result = events.find((e) => e.type === "result") as Extract<
        RunEvent,
        { type: "result" }
      >;
      expect(detail).toMatchObject({
        status: finished.status,
        turns: finished.turns,
        usage: finished.usage,
        headSha: "a".repeat(40),
        partial: true,
        skippedFiles: ["big.lock"],
        commentCount: result.result.comments.length,
        riskScore: result.result.riskScore,
        post: null,
      });
      expect(detail?.costUsd).toBeCloseTo(finished.costUsd, 6);
      // Wall clock (50 ms per tick), not the recording's `t`.
      expect(detail?.latencyMs).toBeGreaterThan(0);
      expect(detail?.latencyMs).toBe((detail?.latencyMs ?? 0) - ((detail?.latencyMs ?? 0) % 50));
      const [row] = await rawDb.select().from(reviewRuns).where(eq(reviewRuns.id, id));
      expect(row?.firstEventMs).toBe(50);
      expect(row?.finishedAt).not.toBeNull();
      const seqs = detail?.toolCalls.map((c) => c.seq) ?? [];
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(seqs.length).toBe(events.filter((e) => e.type === "tool.started").length);
      expect(detail?.toolCalls.every((c) => c.ok)).toBe(true);
    });
  });

  it("stores an unfinished stream as cancelled and never overwrites a finished run", async () => {
    await withTestDb(async (rawDb) => {
      const db = rawDb as unknown as Db;
      const id = await createRun(input, db);
      const events = couponEvents(id);
      const gen = withRecording(from(events), id, { db });
      await gen.next();
      await gen.return(undefined);
      const d = await getRunDetail(id, db);
      expect(d).toMatchObject({
        status: "cancelled",
        errorCode: "aborted",
        errorMessage: CANCELLED_MESSAGE,
      });
      // A second recording of the finished stream does not flip the terminal row.
      await collect(withRecording(from(events), id, { db }));
      expect((await getRunDetail(id, db))?.status).toBe("cancelled");
    });
  });

  it("returns null for unknown or malformed ids and lists newest first", async () => {
    await withTestDb(async (rawDb) => {
      const db = rawDb as unknown as Db;
      expect(await getRunDetail("not-a-uuid", db)).toBeNull();
      expect(await getRunDetail("22222222-2222-4222-8222-222222222222", db)).toBeNull();
      const a = await createRun(input, db);
      const b = await createRun({ ...input, source: "live" }, db);
      const all = await listRuns({}, db);
      expect(all.map((r) => r.id)).toEqual([b, a]);
      expect(all.every((r) => RunSummary.safeParse(r).success)).toBe(true);
      expect((await listRuns({ source: "live" }, db)).map((r) => r.id)).toEqual([b]);
      expect(await listRuns({ limit: 1 }, db)).toHaveLength(1);
    });
  });
});
