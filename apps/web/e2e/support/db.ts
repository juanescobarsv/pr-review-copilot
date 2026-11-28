import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../../src/db/schema";
import { E2E_LIMITS, e2eEnv } from "./env";

export { SEED_RUN_IDS as SEED_RUNS } from "../../src/db/seed-data/runs";

/** Advisory-lock key that serializes budget-touching specs across workers. */
const BUDGET_LOCK = 727_001;

let pool: Pool | undefined;
function getPool(): Pool {
  if (!pool) {
    pool = new Pool({ connectionString: e2eEnv().dbUrl, max: 4 });
    pool.on("error", () => {});
  }
  return pool;
}
const db = () => drizzle(getPool(), { schema });

export type RunRow = typeof schema.reviewRuns.$inferSelect;
export type RunWithTrace = RunRow & {
  comments: (typeof schema.reviewComments.$inferSelect)[];
  toolCalls: (typeof schema.toolCalls.$inferSelect)[];
};

/** A run with its comments and tool calls ordered as stored, or undefined. */
export async function getRun(id: string): Promise<RunWithTrace | undefined> {
  const d = db();
  const [run] = await d.select().from(schema.reviewRuns).where(eq(schema.reviewRuns.id, id));
  if (!run) return undefined;
  const comments = await d
    .select()
    .from(schema.reviewComments)
    .where(eq(schema.reviewComments.runId, id));
  const calls = await d.select().from(schema.toolCalls).where(eq(schema.toolCalls.runId, id));
  return {
    ...run,
    comments: comments.sort((a, b) => a.idx - b.idx),
    toolCalls: calls.sort((a, b) => a.seq - b.seq),
  };
}

export interface RunFilter {
  sampleId?: string;
  keySource?: RunRow["keySource"];
  source?: RunRow["source"];
  status?: RunRow["status"];
  model?: string;
}

/** The newest run matching the filter (for example the run the UI just created), or undefined. */
export async function latestRun(filter: RunFilter = {}): Promise<RunWithTrace | undefined> {
  const t = schema.reviewRuns;
  const conds = [
    filter.sampleId !== undefined ? eq(t.sampleId, filter.sampleId) : undefined,
    filter.keySource !== undefined ? eq(t.keySource, filter.keySource) : undefined,
    filter.source !== undefined ? eq(t.source, filter.source) : undefined,
    filter.status !== undefined ? eq(t.status, filter.status) : undefined,
    filter.model !== undefined ? eq(t.model, filter.model) : undefined,
  ].filter((c) => c !== undefined);
  const [row] = await db()
    .select({ id: t.id })
    .from(t)
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(desc(t.createdAt))
    .limit(1);
  return row ? getRun(row.id) : undefined;
}

export type PostedReviewRow = typeof schema.postedReviews.$inferSelect;

/** The posting claim of a run (status, commentIdxs, payload, attempts, GitHub ids), or undefined. */
export async function getPostedReview(runId: string): Promise<PostedReviewRow | undefined> {
  const [row] = await db()
    .select()
    .from(schema.postedReviews)
    .where(eq(schema.postedReviews.runId, runId));
  return row;
}

/** Inserts a posting claim (for tests of the helpers or of the posting UI states). */
export async function insertPostedReview(
  runId: string,
  values: Partial<Omit<PostedReviewRow, "runId">> & Pick<PostedReviewRow, "headSha">,
): Promise<void> {
  await db()
    .insert(schema.postedReviews)
    .values({ status: "pending", commentIdxs: [], ...values, runId });
}

/** Deletes the posting claim so a retried or repeated posting test starts clean. */
export async function resetPostedReview(runId: string): Promise<void> {
  await db().delete(schema.postedReviews).where(eq(schema.postedReviews.runId, runId));
}

export interface BudgetRow {
  day: string;
  spentUsd: number;
  reservedUsd: number;
  runs: number;
}

export const todayUtc = (): string => new Date().toISOString().slice(0, 10);

/** The day's counter; an absent row reads as zeros (the guard creates it on first use). */
export async function getBudget(day: string = todayUtc()): Promise<BudgetRow> {
  const [row] = await db().select().from(schema.dailyBudget).where(eq(schema.dailyBudget.day, day));
  return {
    day,
    spentUsd: Number(row?.spentUsd ?? 0),
    reservedUsd: Number(row?.reservedUsd ?? 0),
    runs: row?.runs ?? 0,
  };
}

/** Upserts the day's counter; omitted fields keep their value (zero for a new row). */
export async function setBudget(
  values: Partial<Pick<BudgetRow, "spentUsd" | "reservedUsd" | "runs">>,
  day: string = todayUtc(),
): Promise<BudgetRow> {
  const next = { ...(await getBudget(day)), ...values };
  const row = {
    day,
    spentUsd: next.spentUsd.toFixed(6),
    reservedUsd: next.reservedUsd.toFixed(6),
    runs: next.runs,
  };
  await db()
    .insert(schema.dailyBudget)
    .values(row)
    .onConflictDoUpdate({ target: schema.dailyBudget.day, set: row });
  return next;
}

/** Removes the day's counter, as on a fresh day. */
export async function resetBudget(day: string = todayUtc()): Promise<void> {
  await db().delete(schema.dailyBudget).where(eq(schema.dailyBudget.day, day));
}

/**
 * Makes the server refuse the next server-key run with `budget_exceeded`: by dollars (the default,
 * spent equals `DAILY_BUDGET_USD`) or by count (`runs` equals `DAILY_RUN_LIMIT`).
 */
export async function exhaustBudget(by: "usd" | "runs" = "usd", day = todayUtc()) {
  return by === "usd"
    ? setBudget({ spentUsd: Number(E2E_LIMITS.DAILY_BUDGET_USD) }, day)
    : setBudget({ runs: Number(E2E_LIMITS.DAILY_RUN_LIMIT) }, day);
}

/**
 * Waits until no run is `running` and `reserved_usd` is 0. A server-key run reconciles its budget
 * inside `after()`, which can finish after the terminal event reached the browser, so a `@budget`
 * test that starts such a run must call this before it ends (the fixture teardown resets the day).
 */
export async function waitForBudgetSettled(day = todayUtc(), timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const [running] = await db()
      .select({ id: schema.reviewRuns.id })
      .from(schema.reviewRuns)
      .where(eq(schema.reviewRuns.status, "running"))
      .limit(1);
    const budget = await getBudget(day);
    if (!running && budget.reservedUsd === 0) return;
    if (Date.now() > deadline) {
      throw new Error("budget did not settle: a run is still running or reserved_usd is not 0");
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Takes the budget lock for the rest of the test (held on a dedicated session) and returns the
 * release function. Used by the `budget` fixture so budget-touching specs never overlap.
 */
export async function lockBudget(): Promise<() => Promise<void>> {
  const client = await getPool().connect();
  await client.query("select pg_advisory_lock($1)", [BUDGET_LOCK]);
  return async () => {
    try {
      await client.query("select pg_advisory_unlock($1)", [BUDGET_LOCK]);
    } finally {
      client.release();
    }
  };
}

export async function closeDb(): Promise<void> {
  const p = pool;
  pool = undefined;
  await p?.end();
}
