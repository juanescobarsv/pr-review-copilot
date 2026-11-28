// Adapted from the T12 security review's adversarial probe suite.
import { eq, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/node-postgres";
import { expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { dailyBudget, reviewRuns } from "@/db/schema";
import { describeDb, quietPool, withTestDb, type TestDb } from "@/db/test-db";
import { BudgetUnavailableError, createBudgetGuard } from "./index";

const cfg = { dailyBudgetUsd: 3, dailyRunLimit: 40 };

async function newRun(db: TestDb, keySource: "server" | "byo" = "server") {
  const [r] = await db
    .insert(reviewRuns)
    .values({
      prUrl: "https://github.com/o/r/pull/1",
      owner: "o",
      repo: "r",
      prNumber: 1,
      engine: "messages",
      model: "claude-haiku-5-5",
      keySource,
    })
    .returning();
  return r!;
}

it("every value reaches SQL as a bound parameter", async () => {
  const dialect = new PgDialect();
  const seen: { sql: string; params: unknown[] }[] = [];
  const fake = {
    execute: async (q: ReturnType<typeof sql>) => {
      const built = dialect.sqlToQuery(q);
      seen.push({ sql: built.sql, params: built.params });
      return { rows: [{ eligible: 1, day: null, reset_at: "x", n: "0" }] };
    },
  } as unknown as Db;
  const evil = "x'; drop table review_runs; --";
  const g = createBudgetGuard(fake, cfg);
  await g.reserve({ runId: evil, capUsd: 0.75 });
  await g.reconcile({ runId: evil, actualUsd: 0.1, modelCalled: true });
  expect(seen.length).toBeGreaterThan(0);
  for (const s of seen) {
    expect(s.sql).not.toContain("drop table");
    expect(s.sql).not.toContain("0.750000");
    expect(s.sql).not.toContain("3.000000");
  }
  expect(seen.some((s) => s.params.includes(evil))).toBe(true);
});

describeDb("adversarial budget probes", () => {
  it("real database failures carry no SQL, values or cause", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(db as unknown as Db, cfg);
      const marker = "not-a-uuid-MARKER-9f3";
      const err = await g
        .reconcile({ runId: marker, actualUsd: 0.1, modelCalled: true })
        .catch((e: unknown) => e as Error);
      expect(err).toBeInstanceOf(BudgetUnavailableError);
      const dump = JSON.stringify({
        s: String(err),
        stack: (err as Error).stack,
        cause: String((err as { cause?: unknown }).cause),
        props: Object.getOwnPropertyNames(err as object),
      });
      expect(dump).not.toContain(marker);
      expect(dump).not.toMatch(/review_runs|daily_budget|uuid|select|update /i);
    });
  });

  it("previous-day reservations settle against their own day, today is untouched", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(db as unknown as Db, cfg);
      const y = (
        (await db.execute(sql`select ((now() at time zone 'utc')::date - 1)::text as y`)).rows as {
          y: string;
        }[]
      )[0]!.y;
      await db.insert(dailyBudget).values({ day: y, spentUsd: "2", reservedUsd: "1.5", runs: 5 });
      const a = await newRun(db);
      const b = await newRun(db);
      for (const run of [a, b]) {
        await db
          .update(reviewRuns)
          .set({
            reservedUsd: "0.75",
            budgetDay: y,
            createdAt: new Date(Date.now() - (run === b ? 20 : 2) * 60_000),
          })
          .where(eq(reviewRuns.id, run.id));
      }
      const next = await newRun(db);
      expect((await g.reserve({ runId: next.id, capUsd: 0.75 })).ok).toBe(true); // sweeps b
      expect(await g.reconcile({ runId: a.id, actualUsd: 0.2, modelCalled: true })).toBe(true);
      const rows = Object.fromEntries((await db.select().from(dailyBudget)).map((r) => [r.day, r]));
      expect(Number(rows[y]!.spentUsd)).toBeCloseTo(2 + 0.75 + 0.2);
      expect(Number(rows[y]!.reservedUsd)).toBe(0);
      const todayRow = Object.values(rows).find((r) => r.day !== y)!;
      expect(Number(todayRow.reservedUsd)).toBe(0.75);
      expect(Number(todayRow.spentUsd)).toBe(0);
    });
  });

  it("stress: mixed reserve / double reconcile / sweep never admits past the budget", async () => {
    await withTestDb(async (db, url, track) => {
      const pool = track(quietPool(url, 24));
      const g = createBudgetGuard(drizzle(pool, { schema }) as unknown as Db, {
        dailyBudgetUsd: 3,
        dailyRunLimit: 1000,
      });
      let stop = false;
      let maxTotal = 0;
      let minReserved = Infinity;
      const sampler = (async () => {
        while (!stop) {
          const { rows } = await pool.query(
            "select spent_usd::float8 as s, reserved_usd::float8 as r from daily_budget",
          );
          for (const r of rows as { s: number; r: number }[]) {
            maxTotal = Math.max(maxTotal, r.s + r.r);
            minReserved = Math.min(minReserved, r.r);
          }
        }
      })();
      let booked = 0;
      let errors = 0;
      const worker = async (i: number) => {
        for (let k = 0; k < 8; k++) {
          try {
            const run = await newRun(db);
            const r = await g.reserve({ runId: run.id, capUsd: 0.75 });
            if (!r.ok) continue;
            const actual = ((i + k) % 7) * 0.01;
            const call = { runId: run.id, actualUsd: actual, modelCalled: actual > 0 };
            const rs = await Promise.all([g.reconcile(call), g.reconcile(call), g.sweepStale()]);
            if ((rs[0] ? 1 : 0) + (rs[1] ? 1 : 0) !== 1) errors++;
            booked += actual;
          } catch {
            errors++;
          }
        }
      };
      await Promise.all(Array.from({ length: 24 }, (_, i) => worker(i)));
      stop = true;
      await sampler;
      const row = (await db.select().from(dailyBudget))[0]!;
      expect(errors).toBe(0);
      expect(maxTotal).toBeLessThanOrEqual(3 + 1e-9);
      expect(minReserved).toBeGreaterThanOrEqual(0);
      expect(Number(row.reservedUsd)).toBe(0);
      expect(Number(row.spentUsd)).toBeCloseTo(booked, 6);
    });
  });
});
