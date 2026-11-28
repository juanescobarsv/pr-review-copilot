import { sql } from "drizzle-orm";
import type { BudgetStatus } from "@prc/shared";
import type { Db } from "@/db/client";
import { serverEnv } from "@/lib/env";

/** A reservation older than this with the run still `running` is settled by the sweep (ADR-018). */
export const STALE_AFTER_MINUTES = 10;

export type BudgetConfig = { dailyBudgetUsd: number; dailyRunLimit: number };

export type ReserveResult =
  | { ok: true; day: string; reservedUsd: number }
  | { ok: false; code: "budget_exceeded"; resetAt: string };

/** Fixed message: the underlying database error (SQL, values) is never surfaced. */
export class BudgetUnavailableError extends Error {
  constructor() {
    super("Budget guard unavailable");
    this.name = "BudgetUnavailableError";
  }
}

const usd = (n: number): string => n.toFixed(6);

/** Mirrors the env schema bounds (`env.ts`): the factory is exported, so it validates itself. */
const MAX_BUDGET_USD = 100;
const MAX_RUN_LIMIT = 1000;

async function rows<T>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  try {
    const res = (await db.execute(query)) as unknown as { rows: T[] };
    return res.rows;
  } catch (err) {
    // SQLSTATE only: the message can echo SQL and bound values.
    const code = (err as { code?: unknown } | null)?.code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      console.error(`budget db error (${code})`);
    }
    throw new BudgetUnavailableError();
  }
}

const NEXT_UTC_MIDNIGHT = sql`to_char(((now() at time zone 'utc')::date + 1)::timestamp, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/**
 * Budget guard over `daily_budget` (ADR-005, ADR-018). Every operation is one atomic SQL
 * statement because `neon-http` has no interactive transactions (ADR-017). Days are UTC and come
 * from the database clock.
 *
 * Pipeline contract (T21): `createRun` first (a `running` server-key row with `reserved_usd = 0`),
 * then `reserve({ runId, capUsd })`, which records the reservation on that row in the same
 * statement, so a reservation can never exist without a run row the sweep can find. Later
 * `reconcile({ runId, ... })` may run before or after the terminal status is persisted.
 */
export function createBudgetGuard(db: Db, config: BudgetConfig) {
  if (
    !Number.isFinite(config.dailyBudgetUsd) ||
    config.dailyBudgetUsd <= 0 ||
    config.dailyBudgetUsd > MAX_BUDGET_USD ||
    !Number.isInteger(config.dailyRunLimit) ||
    config.dailyRunLimit < 1 ||
    config.dailyRunLimit > MAX_RUN_LIMIT
  ) {
    throw new RangeError("Invalid budget configuration");
  }
  const budget = usd(config.dailyBudgetUsd);

  /**
   * Settles runs older than the threshold that are still `running` (marked `failed` with
   * `orphaned`) or still hold a reservation (status untouched, e.g. a crash between the terminal
   * write and `reconcile`). The reservation of a server-key run is settled at the reserved amount
   * (spent += reserved, reserved -= reserved); BYO rows never move the counter. Over-counts rather
   * than overspends. Idempotent: the run's own `reserved_usd` is zeroed and rows locked by a
   * concurrent `reconcile` are skipped. Returns the number of rows processed.
   */
  async function sweepStale(): Promise<number> {
    const res = await rows<{ n: string }>(
      db,
      sql`
      with stale as (
        update review_runs r
           set status = case when r.status = 'running' then 'failed' else r.status end,
               error_code = case when r.status = 'running' then 'orphaned' else r.error_code end,
               error_message = case when r.status = 'running'
                 then 'Run did not finish and was settled by the budget sweep' else r.error_message end,
               finished_at = case when r.status = 'running' then now() else r.finished_at end,
               reserved_usd = 0
          from (select id, budget_day,
                       case when key_source = 'server' then reserved_usd else 0 end as amt
                  from review_runs
                 where (status = 'running' or reserved_usd > 0)
                   and created_at < now() - make_interval(mins => ${STALE_AFTER_MINUTES})
                   for update skip locked) s
         where r.id = s.id
        returning s.budget_day as d, s.amt as amt
      ), agg as (
        select d, sum(amt) as amt from stale where d is not null and amt > 0 group by d
      ), settled as (
        update daily_budget b
           set spent_usd = b.spent_usd + agg.amt,
               reserved_usd = greatest(b.reserved_usd - agg.amt, 0)
          from agg where b.day = agg.d
        returning 1
      )
      select count(*)::text as n from stale`,
    );
    return Number(res[0]?.n ?? 0);
  }

  /**
   * Reserves `capUsd` and one run slot for `runId` in ONE statement: it conditionally upserts
   * today's `daily_budget` row (guarded on first insert too) and writes `reserved_usd` and
   * `budget_day` onto the run row, only if that row exists, is a server-key run and holds no
   * reservation yet. A missing or ineligible run throws `BudgetUnavailableError`.
   */
  async function reserve(input: { runId: string; capUsd: number }): Promise<ReserveResult> {
    const capUsd = input.capUsd;
    if (!Number.isFinite(capUsd) || capUsd > MAX_BUDGET_USD || !(Number(usd(capUsd)) > 0)) {
      throw new RangeError("Invalid reservation cap");
    }
    await sweepStale();
    const cap = usd(capUsd);
    const res = await rows<{ eligible: number; day: string | null; reset_at: string }>(
      db,
      sql`
      with target as (
        select id from review_runs
         where id = ${input.runId}::uuid and key_source = 'server' and status = 'running'
           and reserved_usd = 0
           for update
      ), up as (
        insert into daily_budget (day, reserved_usd, runs)
        select d, ${cap}::numeric, 1
          from (select (now() at time zone 'utc')::date as d) t
         where exists (select 1 from target)
           and ${cap}::numeric <= ${budget}::numeric and ${config.dailyRunLimit}::int >= 1
        on conflict (day) do update
           set reserved_usd = daily_budget.reserved_usd + excluded.reserved_usd,
               runs = daily_budget.runs + 1
         where daily_budget.spent_usd + daily_budget.reserved_usd + excluded.reserved_usd <= ${budget}::numeric
           and daily_budget.runs < ${config.dailyRunLimit}::int
        returning day
      ), attach as (
        update review_runs r set reserved_usd = ${cap}::numeric, budget_day = up.day
          from up where r.id = ${input.runId}::uuid
        returning r.id
      )
      select (select count(*) from target)::int as eligible,
             (select day::text from up) as day,
             (select count(*) from attach) as attached,
             ${NEXT_UTC_MIDNIGHT} as reset_at`,
    );
    const row = res[0];
    if (!row || row.eligible !== 1) throw new BudgetUnavailableError();
    if (row.day) return { ok: true, day: row.day, reservedUsd: Number(cap) };
    return { ok: false, code: "budget_exceeded", resetAt: row.reset_at };
  }

  /**
   * Releases the run's reservation, books `actualUsd` and, when no model call was made, returns
   * the run slot. The amount and day come from the run row (filled by `reserve`). Exactly-once:
   * the claim locks the row (`for update`), requires `reserved_usd > 0` and zeroes it in the same
   * statement, so a repeat, a concurrent call or a run the sweep already settled is a no-op and
   * `reserved_usd >= 0` is never violated. The run's status is irrelevant, so it may run before or
   * after the terminal status is written. A non-finite `actualUsd` is settled at the reserved
   * amount (never stored as NaN). BYO-key runs never touch the counter. Returns whether anything
   * was released.
   */
  async function reconcile(input: {
    runId: string;
    actualUsd: number;
    modelCalled: boolean;
  }): Promise<boolean> {
    const actual = Number.isFinite(input.actualUsd) ? usd(Math.max(0, input.actualUsd)) : null;
    const slot = input.modelCalled ? 0 : 1;
    const res = await rows<{ day: string }>(
      db,
      sql`
      with claim as (
        update review_runs r set reserved_usd = 0
          from (select id, budget_day, reserved_usd as amt
                  from review_runs
                 where id = ${input.runId}::uuid and key_source = 'server'
                   and reserved_usd > 0 and budget_day is not null
                   for update) s
         where r.id = s.id
        returning s.budget_day as d, s.amt as amt
      )
      update daily_budget b
         set reserved_usd = greatest(b.reserved_usd - claim.amt, 0),
             spent_usd = b.spent_usd + coalesce(${actual}::numeric, claim.amt),
             runs = greatest(b.runs - ${slot}::int, 0)
        from claim where b.day = claim.d
      returning b.day::text as day`,
    );
    return res.length > 0;
  }

  /** Today's counters for the UI. `remainingUsd` is clamped at 0. */
  async function getBudgetStatus(): Promise<BudgetStatus> {
    const res = await rows<{
      spent: string | null;
      reserved: string | null;
      runs: number | null;
      reset_at: string;
    }>(
      db,
      sql`select b.spent_usd::text as spent, b.reserved_usd::text as reserved, b.runs as runs,
                 ${NEXT_UTC_MIDNIGHT} as reset_at
            from (select (now() at time zone 'utc')::date as d) t
            left join daily_budget b on b.day = t.d`,
    );
    const r = res[0];
    if (!r) throw new BudgetUnavailableError();
    const spentUsd = Number(r.spent ?? 0);
    const reservedUsd = Number(r.reserved ?? 0);
    return {
      dailyBudgetUsd: config.dailyBudgetUsd,
      spentUsd,
      reservedUsd,
      remainingUsd: Math.max(0, config.dailyBudgetUsd - spentUsd - reservedUsd),
      runs: Number(r.runs ?? 0),
      runLimit: config.dailyRunLimit,
      resetAt: r.reset_at,
    };
  }

  return { reserve, reconcile, sweepStale, getBudgetStatus };
}

export type BudgetGuard = ReturnType<typeof createBudgetGuard>;

/** Guard over the app database with limits from the validated environment. */
export function budgetGuardFromEnv(db: Db): BudgetGuard {
  const env = serverEnv();
  return createBudgetGuard(db, {
    dailyBudgetUsd: env.DAILY_BUDGET_USD,
    dailyRunLimit: env.DAILY_RUN_LIMIT,
  });
}
