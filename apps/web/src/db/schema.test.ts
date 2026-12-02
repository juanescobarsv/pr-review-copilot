import { getTableName } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { createDb, isNeonUrl } from "./client";
import * as schema from "./schema";
import { describeDb, withTestDb } from "./test-db";

const TABLES = [
  "review_runs",
  "review_comments",
  "tool_calls",
  "daily_budget",
  "posted_reviews",
  "github_cache",
  "eval_runs",
  "demo_rate_limit",
];

it("declares the eight tables of architecture section 6", () => {
  const names = Object.values(schema).map((t) => getTableName(t));
  expect(names.sort()).toEqual([...TABLES].sort());
});

it("picks the driver by host", () => {
  expect(isNeonUrl("postgres://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db")).toBe(true);
  expect(isNeonUrl("postgres://prc:prc@localhost:5432/prc")).toBe(false);
  expect(isNeonUrl("postgres://u:p@notneon.tech.example.com/db")).toBe(false);
  // Constructing a node-postgres client is lazy and does not connect.
  expect(createDb("postgres://prc:prc@localhost:5432/prc")).toBeDefined();
});

describeDb("migration on a real Postgres", () => {
  it("creates all eight tables and enforces constraints", async () => {
    await withTestDb(async (db) => {
      const res = await db.execute<{ table_name: string }>(
        sql`select table_name from information_schema.tables where table_schema = 'public' order by 1`,
      );
      const have = res.rows.map((r) => r.table_name);
      for (const t of TABLES) expect(have).toContain(t);

      const [run] = await db
        .insert(schema.reviewRuns)
        .values({
          prUrl: "https://github.com/o/r/pull/1",
          owner: "o",
          repo: "r",
          prNumber: 1,
          engine: "replay",
          model: "claude-haiku-5-5",
        })
        .returning();
      expect(run?.status).toBe("running");
      expect(run?.costUsd).toBe("0.000000");

      const comment = {
        runId: run!.id,
        idx: 0,
        path: "a.ts",
        line: 1,
        severity: "major",
        category: "bug",
        title: "t",
        body: "b",
      };
      await db.insert(schema.reviewComments).values(comment);
      await expect(db.insert(schema.reviewComments).values(comment)).rejects.toThrow();

      expect(run?.skippedFiles).toEqual([]);
      await expect(
        db.insert(schema.dailyBudget).values({ day: "2026-01-01", runs: -1 }),
      ).rejects.toThrow();
      await db.insert(schema.toolCalls).values({
        runId: run!.id,
        seq: 0,
        turn: 1,
        tool: "get_pr",
        ok: true,
        durationMs: 5,
        outputBytes: 10,
      });
      const [call] = await db.select().from(schema.toolCalls);
      expect(call?.input).toEqual({});
      await db.insert(schema.postedReviews).values({
        runId: run!.id,
        status: "pending",
        headSha: "a".repeat(40),
        commentIdxs: [0],
        githubReviewId: 4_000_000_000,
      });
      const [posted] = await db.select().from(schema.postedReviews);
      expect(posted?.githubReviewId).toBe(4_000_000_000);

      await db.delete(schema.reviewRuns);
      expect(await db.select().from(schema.reviewComments)).toHaveLength(0);
    });
  });
});
