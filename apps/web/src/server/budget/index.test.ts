import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { dailyBudget, reviewRuns } from "@/db/schema";
import { describeDb, quietPool, withTestDb, type TestDb } from "@/db/test-db";
import { BudgetUnavailableError, createBudgetGuard } from "./index";

const cfg = { dailyBudgetUsd: 3, dailyRunLimit: 40 };
const asDb = (db: TestDb) => db as unknown as Db;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `createRun` stand-in: a `running` row with no reservation. */
async function newRun(
  db: TestDb,
  o: { keySource?: "server" | "byo"; ageMin?: number; status?: "running" | "succeeded" } = {},
) {
  const [r] = await db
    .insert(reviewRuns)
    .values({
      prUrl: "https://github.com/o/r/pull/1",
      owner: "o",
      repo: "r",
      prNumber: 1,
      engine: "messages",
      model: "claude-haiku-5-5",
      keySource: o.keySource ?? "server",
      status: o.status ?? "running",
      createdAt: new Date(Date.now() - (o.ageMin ?? 0) * 60_000),
    })
    .returning();
  return r!;
}

/** Run row plus a successful reservation of `cap`. */
async function reservedRun(
  db: TestDb,
  g: ReturnType<typeof createBudgetGuard>,
  o: Parameters<typeof newRun>[1] = {},
  cap = 0.75,
) {
  const run = await newRun(db, { ...o, ageMin: 0 });
  const r = await g.reserve({ runId: run.id, capUsd: cap });
  if (!r.ok) throw new Error("expected reservation");
  return run;
}

/** Ages runs after all reservations exist, so a later `reserve` does not sweep them early. */
const ageRuns = async (db: TestDb, ids: string[], min: number) => {
  for (const id of ids) {
    await db
      .update(reviewRuns)
      .set({ createdAt: new Date(Date.now() - min * 60_000) })
      .where(eq(reviewRuns.id, id));
  }
};

const today = async (db: TestDb) =>
  (await db.select().from(dailyBudget))[0] ?? { spentUsd: "0", reservedUsd: "0", runs: 0 };
const getRun = async (db: TestDb, id: string) =>
  (await db.select().from(reviewRuns).where(eq(reviewRuns.id, id)))[0]!;

/** Holds `FOR UPDATE`-compatible row locks on a separate connection until `release()`. */
async function lockRuns(pool: Pool, ids: string[]) {
  const c = await pool.connect();
  await c.query("begin");
  for (const id of ids) {
    await c.query("update review_runs set reserved_usd = reserved_usd where id = $1", [id]);
  }
  return {
    release: async () => {
      await c.query("commit");
      c.release();
    },
  };
}

it("never surfaces database error text", async () => {
  const broken = {
    execute: async () => {
      throw new Error("select secret from daily_budget where password = 'hunter2'");
    },
  } as unknown as Db;
  const g = createBudgetGuard(broken, cfg);
  const err = await g.getBudgetStatus().catch((e: unknown) => e);
  expect(err).toBeInstanceOf(BudgetUnavailableError);
  expect((err as Error).message).not.toMatch(/hunter2|select/);
});

it("validates its configuration", () => {
  const db = {} as Db;
  for (const dailyBudgetUsd of [NaN, Infinity, 0, -1, 101]) {
    expect(() => createBudgetGuard(db, { dailyBudgetUsd, dailyRunLimit: 40 })).toThrow(RangeError);
  }
  for (const dailyRunLimit of [NaN, Infinity, 0, -1, 1.5, 1001]) {
    expect(() => createBudgetGuard(db, { dailyBudgetUsd: 3, dailyRunLimit })).toThrow(RangeError);
  }
});

describeDb("budget guard on real Postgres", () => {
  it("20 concurrent reserves with $3 and $0.75 cap yield exactly 4 successes", async () => {
    await withTestDb(async (db, url, track) => {
      const g = createBudgetGuard(
        drizzle(track(quietPool(url, 12)), { schema }) as unknown as Db,
        cfg,
      );
      const runs = await Promise.all(Array.from({ length: 20 }, () => newRun(db)));
      const results = await Promise.all(runs.map((r) => g.reserve({ runId: r.id, capUsd: 0.75 })));
      expect(results.filter((r) => r.ok)).toHaveLength(4);
      const denied = results.find((r) => !r.ok);
      expect(denied).toMatchObject({ code: "budget_exceeded" });
      expect(denied && !denied.ok && denied.resetAt).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00Z$/);
      const row = await today(db);
      expect(Number(row.reservedUsd)).toBe(3);
      expect(row.runs).toBe(4);
      // Only admitted runs carry a reservation.
      const held = (await db.select().from(reviewRuns)).filter((r) => Number(r.reservedUsd) > 0);
      expect(held).toHaveLength(4);
    });
  });

  it("enforces the run limit", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), { dailyBudgetUsd: 3, dailyRunLimit: 2 });
      const runs = await Promise.all(Array.from({ length: 6 }, () => newRun(db)));
      const results = await Promise.all(runs.map((r) => g.reserve({ runId: r.id, capUsd: 0.1 })));
      expect(results.filter((r) => r.ok)).toHaveLength(2);
    });
  });

  it("refuses a cap above the whole budget even on the first insert, leaving the run clean", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const run = await newRun(db);
      expect((await g.reserve({ runId: run.id, capUsd: 3.5 })).ok).toBe(false);
      expect(await db.select().from(dailyBudget)).toHaveLength(0);
      expect(Number((await getRun(db, run.id)).reservedUsd)).toBe(0);
    });
  });

  it("reserve attaches the reservation to the run row and rejects ineligible runs", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const run = await newRun(db);
      const r = await g.reserve({ runId: run.id, capUsd: 0.75 });
      if (!r.ok) throw new Error("expected reservation");
      const row = await getRun(db, run.id);
      expect(Number(row.reservedUsd)).toBe(0.75);
      expect(row.budgetDay).toBe(r.day);
      // Already reserved, unknown run, BYO run: no counter movement, fixed error.
      const byo = await newRun(db, { keySource: "byo" });
      for (const runId of [run.id, "00000000-0000-4000-8000-000000000000", byo.id]) {
        await expect(g.reserve({ runId, capUsd: 0.75 })).rejects.toBeInstanceOf(
          BudgetUnavailableError,
        );
      }
      expect(await today(db)).toMatchObject({ runs: 1 });
      expect(Number((await today(db)).reservedUsd)).toBe(0.75);
    });
  });

  it("cannot reserve for a run that is no longer running", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const done = await newRun(db, { status: "succeeded" });
      await expect(g.reserve({ runId: done.id, capUsd: 0.75 })).rejects.toBeInstanceOf(
        BudgetUnavailableError,
      );
      // A reconciled run (terminal, reservation released) cannot be reserved again either.
      const run = await reservedRun(db, g);
      await g.reconcile({ runId: run.id, actualUsd: 0.1, modelCalled: true });
      await db.update(reviewRuns).set({ status: "succeeded" }).where(eq(reviewRuns.id, run.id));
      await expect(g.reserve({ runId: run.id, capUsd: 0.75 })).rejects.toBeInstanceOf(
        BudgetUnavailableError,
      );
      expect(await db.select().from(dailyBudget)).toHaveLength(1);
      expect((await today(db)).runs).toBe(1);
      expect(Number((await today(db)).reservedUsd)).toBe(0);
    });
  });

  it("rejects caps that are non-finite or round to zero", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const run = await newRun(db);
      for (const capUsd of [NaN, Infinity, -Infinity, 0, -0.5, 1e-7, 1e21]) {
        await expect(g.reserve({ runId: run.id, capUsd })).rejects.toBeInstanceOf(RangeError);
      }
      expect(await db.select().from(dailyBudget)).toHaveLength(0);
    });
  });

  it("reserve then reconcile leaves reserved 0, books actual cost, and is idempotent", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const run = await reservedRun(db, g);
      expect(await g.reconcile({ runId: run.id, actualUsd: 0.12, modelCalled: true })).toBe(true);
      expect(await g.reconcile({ runId: run.id, actualUsd: 0.12, modelCalled: true })).toBe(false);
      const row = await today(db);
      expect(Number(row.reservedUsd)).toBe(0);
      expect(Number(row.spentUsd)).toBeCloseTo(0.12);
      expect(row.runs).toBe(1);
    });
  });

  it("books correctly when the terminal status was written first (terminal-first order)", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      for (let i = 0; i < 6; i++) {
        const run = await reservedRun(db, g);
        await db.update(reviewRuns).set({ status: "succeeded" }).where(eq(reviewRuns.id, run.id));
        expect(await g.reconcile({ runId: run.id, actualUsd: 0.01, modelCalled: true })).toBe(true);
        expect(await g.reconcile({ runId: run.id, actualUsd: 0.01, modelCalled: true })).toBe(
          false,
        );
      }
      const row = await today(db);
      expect(Number(row.reservedUsd)).toBe(0);
      expect(Number(row.spentUsd)).toBeCloseTo(0.06);
    });
  });

  it("returns the run slot when no model call was made", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const run = await reservedRun(db, g);
      await g.reconcile({ runId: run.id, actualUsd: 0, modelCalled: false });
      const row = await today(db);
      expect(row.runs).toBe(0);
      expect(Number(row.reservedUsd)).toBe(0);
    });
  });

  it("settles a non-finite actual cost at the reserved amount, never NaN", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const run = await reservedRun(db, g);
      expect(await g.reconcile({ runId: run.id, actualUsd: NaN, modelCalled: true })).toBe(true);
      expect(Number((await today(db)).spentUsd)).toBe(0.75);
      const next = await reservedRun(db, g, {}, 0.5);
      expect(await g.reconcile({ runId: next.id, actualUsd: Infinity, modelCalled: true })).toBe(
        true,
      );
      expect(Number((await today(db)).spentUsd)).toBe(1.25);
      expect((await g.getBudgetStatus()).spentUsd).toBe(1.25);
    });
  });

  it("BYO runs never touch the counter, in reconcile or in the sweep", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const server = await reservedRun(db, g);
      const byo = await newRun(db, { keySource: "byo", ageMin: 30 });
      // Even a (mistakenly) stored reservation on a BYO row must not move the counter.
      await db
        .update(reviewRuns)
        .set({ reservedUsd: "0.75", budgetDay: (await getRun(db, server.id)).budgetDay })
        .where(eq(reviewRuns.id, byo.id));
      expect(await g.reconcile({ runId: byo.id, actualUsd: 0.5, modelCalled: true })).toBe(false);
      expect(await g.sweepStale()).toBe(1);
      const b = await getRun(db, byo.id);
      expect(b).toMatchObject({ status: "failed", errorCode: "orphaned" });
      expect(Number(b.reservedUsd)).toBe(0);
      const row = await today(db);
      expect(Number(row.reservedUsd)).toBe(0.75);
      expect(Number(row.spentUsd)).toBe(0);
      expect(await g.reconcile({ runId: server.id, actualUsd: 0.1, modelCalled: true })).toBe(true);
      expect(Number((await today(db)).spentUsd)).toBeCloseTo(0.1);
    });
  });

  it("sweeps stale running runs as orphaned and settles at the reserved amount", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const stale = await reservedRun(db, g);
      const fresh = await reservedRun(db, g);
      await ageRuns(db, [stale.id], 11);
      expect(await g.sweepStale()).toBe(1);
      expect(await g.sweepStale()).toBe(0);
      const s = await getRun(db, stale.id);
      expect(s).toMatchObject({ status: "failed", errorCode: "orphaned" });
      expect(s.finishedAt).not.toBeNull();
      expect((await getRun(db, fresh.id)).status).toBe("running");
      const row = await today(db);
      expect(Number(row.reservedUsd)).toBe(0.75);
      expect(Number(row.spentUsd)).toBe(0.75);
      // A late reconcile of the swept run is a no-op.
      expect(await g.reconcile({ runId: stale.id, actualUsd: 0.2, modelCalled: true })).toBe(false);
      expect(Number((await today(db)).spentUsd)).toBe(0.75);
    });
  });

  it("sweep also settles stale NON-running rows that still hold a reservation, status untouched", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      const run = await reservedRun(db, g);
      await ageRuns(db, [run.id], 30);
      await db.update(reviewRuns).set({ status: "succeeded" }).where(eq(reviewRuns.id, run.id));
      expect(await g.sweepStale()).toBe(1);
      const r = await getRun(db, run.id);
      expect(r.status).toBe("succeeded");
      expect(r.errorCode).toBeNull();
      expect(Number(r.reservedUsd)).toBe(0);
      const row = await today(db);
      expect(Number(row.reservedUsd)).toBe(0);
      expect(Number(row.spentUsd)).toBe(0.75);
    });
  });

  it("reserve runs the sweep first", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), { dailyBudgetUsd: 1, dailyRunLimit: 40 });
      const dead = await reservedRun(db, g);
      const next = await newRun(db);
      await ageRuns(db, [dead.id], 30);
      // Settled at 0.75 spent, so 0.75 + 0.75 > 1 is still refused, but the dead run is orphaned.
      expect((await g.reserve({ runId: next.id, capUsd: 0.75 })).ok).toBe(false);
      expect((await getRun(db, dead.id)).errorCode).toBe("orphaned");
    });
  });

  it("getBudgetStatus reports zeros, then counters, clamped at 0", async () => {
    await withTestDb(async (db) => {
      const g = createBudgetGuard(asDb(db), cfg);
      expect(await g.getBudgetStatus()).toMatchObject({
        spentUsd: 0,
        reservedUsd: 0,
        remainingUsd: 3,
        runs: 0,
        runLimit: 40,
        dailyBudgetUsd: 3,
      });
      await reservedRun(db, g);
      const s = await g.getBudgetStatus();
      expect(s).toMatchObject({ reservedUsd: 0.75, remainingUsd: 2.25, runs: 1 });
      expect(s.resetAt).toMatch(/T00:00:00Z$/);
      await db.update(dailyBudget).set({ spentUsd: "5" });
      expect((await g.getBudgetStatus()).remainingUsd).toBe(0);
    });
  });

  describe("lock-based races (row lock held on a separate connection)", () => {
    it("concurrent reconciles of one run settle exactly once", async () => {
      await withTestDb(async (db, url, track) => {
        const big = drizzle(track(quietPool(url, 10)), { schema }) as unknown as Db;
        const g = createBudgetGuard(big, cfg);
        const run = await reservedRun(db, g);
        const other = await reservedRun(db, g);
        const holder = await lockRuns(track(quietPool(url, 1)), [run.id]);
        const calls = Array.from({ length: 5 }, () =>
          g.reconcile({ runId: run.id, actualUsd: 0.1, modelCalled: true }),
        );
        await sleep(300); // every call has its snapshot and is blocked on the row lock
        await holder.release();
        const results = await Promise.all(calls);
        expect(results.filter(Boolean)).toHaveLength(1);
        const row = await today(db);
        expect(Number(row.reservedUsd)).toBe(0.75); // the other run's reservation is intact
        expect(Number(row.spentUsd)).toBeCloseTo(0.1);
        expect(Number((await getRun(db, other.id)).reservedUsd)).toBe(0.75);
      });
    });

    it("a sweep racing a reconcile on a locked stale run settles it exactly once", async () => {
      await withTestDb(async (db, url, track) => {
        const big = drizzle(track(quietPool(url, 10)), { schema }) as unknown as Db;
        const g = createBudgetGuard(big, cfg);
        const run = await reservedRun(db, g);
        const other = await reservedRun(db, g);
        await ageRuns(db, [run.id], 30);
        const holder = await lockRuns(track(quietPool(url, 1)), [run.id]);
        const sweep = g.sweepStale();
        const rec = g.reconcile({ runId: run.id, actualUsd: 0.1, modelCalled: true });
        await sleep(300);
        await holder.release();
        const [swept, reconciled] = await Promise.all([sweep, rec]);
        // Whichever wins, the run is settled once: the sweep skips a locked row.
        expect(swept + (reconciled ? 1 : 0)).toBe(1);
        const row = await today(db);
        expect(Number(row.reservedUsd)).toBe(0.75);
        expect(Number(row.spentUsd)).toBeCloseTo(reconciled ? 0.1 : 0.75);
        expect(Number((await getRun(db, other.id)).reservedUsd)).toBe(0.75);
      });
    });

    it("concurrent reserves for one run book exactly one cap and one slot", async () => {
      await withTestDb(async (db, url, track) => {
        const big = drizzle(track(quietPool(url, 10)), { schema }) as unknown as Db;
        const g = createBudgetGuard(big, cfg);
        const run = await newRun(db);
        const holder = await lockRuns(track(quietPool(url, 1)), [run.id]);
        const calls = Array.from({ length: 4 }, () =>
          g.reserve({ runId: run.id, capUsd: 0.75 }).then(
            (r) => r.ok,
            () => "rejected" as const,
          ),
        );
        await sleep(300);
        await holder.release();
        const results = await Promise.all(calls);
        expect(results.filter((r) => r === true)).toHaveLength(1);
        expect(results.filter((r) => r === "rejected")).toHaveLength(3);
        const row = await today(db);
        expect(Number(row.reservedUsd)).toBe(0.75);
        expect(row.runs).toBe(1);
        expect(Number((await getRun(db, run.id)).reservedUsd)).toBe(0.75);
      });
    });

    it("concurrent sweeps settle each stale run exactly once", async () => {
      await withTestDb(async (db, url, track) => {
        const big = drizzle(track(quietPool(url, 10)), { schema }) as unknown as Db;
        const g = createBudgetGuard(big, { dailyBudgetUsd: 10, dailyRunLimit: 100 });
        const runs = [];
        for (let i = 0; i < 4; i++) runs.push(await reservedRun(db, g));
        await ageRuns(
          db,
          runs.map((r) => r.id),
          30,
        );
        const holder = await lockRuns(
          track(quietPool(url, 1)),
          runs.map((r) => r.id),
        );
        const sweeps = Array.from({ length: 4 }, () => g.sweepStale());
        await sleep(300);
        await holder.release();
        const swept = (await Promise.all(sweeps)).reduce((a, b) => a + b, 0);
        // Locked rows are skipped while held, so a later sweep finishes any left over.
        const rest = await g.sweepStale();
        expect(swept + rest).toBe(4);
        const row = await today(db);
        expect(Number(row.reservedUsd)).toBe(0);
        expect(Number(row.spentUsd)).toBe(3);
      });
    });
  });
});
