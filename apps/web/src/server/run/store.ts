import { and, desc, eq, lt, sql } from "drizzle-orm";
import {
  PostState,
  RunDetail,
  RunSummary,
  ToolCallRecord,
  type EngineKind,
  type KeySource,
  type ModelId,
  type RunErrorCode,
  type RunEvent,
  type RunSource,
} from "@prc/shared";
import type { Db } from "@/db/client";
import { postedReviews, reviewComments, reviewRuns, toolCalls } from "@/db/schema";

/** Fixed text for failures of the store itself: DB errors carry SQL and values and never leak. */
export const PERSIST_FAILED_MESSAGE = "The run could not be saved.";
export const CANCELLED_MESSAGE = "The run ended before it finished.";

export interface CreateRunInput {
  prUrl: string;
  owner: string;
  repo: string;
  prNumber: number;
  source: RunSource;
  engine: EngineKind;
  model: ModelId;
  keySource?: KeySource;
  sampleId?: string | null;
  headSha?: string | null;
  baseSha?: string | null;
  repoPrivate?: boolean | null;
  /** USD reserved by the budget guard; 0 for BYO-key and recorded runs. */
  reservedUsd?: number;
  /** UTC day (YYYY-MM-DD) the reservation was made on. */
  budgetDay?: string | null;
  traceId?: string | null;
  promptVersion?: string | null;
}

const usd = (n: number): string => n.toFixed(6);

/** Inserts a `running` row and returns its id. */
export function createRun(input: CreateRunInput, db: Db): Promise<string> {
  return guard("create", STORE_CREATE_FAILED_MESSAGE, () => insertRun(input, db));
}

async function insertRun(input: CreateRunInput, db: Db): Promise<string> {
  const [row] = await db
    .insert(reviewRuns)
    .values({
      prUrl: input.prUrl,
      owner: input.owner,
      repo: input.repo,
      prNumber: input.prNumber,
      source: input.source,
      engine: input.engine,
      model: input.model,
      keySource: input.keySource ?? "server",
      status: "running",
      sampleId: input.sampleId ?? null,
      headSha: input.headSha ?? null,
      baseSha: input.baseSha ?? null,
      repoPrivate: input.repoPrivate ?? null,
      reservedUsd: usd(input.reservedUsd ?? 0),
      budgetDay: input.budgetDay ?? null,
      traceId: input.traceId ?? null,
      promptVersion: input.promptVersion ?? null,
    })
    .returning({ id: reviewRuns.id });
  if (!row) throw new Error("createRun returned no row");
  return row.id;
}

/** Stores the OTel trace id of a run (32 lowercase hex, not all zero); returns whether it was set. */
export async function setRunTraceId(runId: string, traceId: string, db: Db): Promise<boolean> {
  if (!UUID.test(runId) || !/^[0-9a-f]{32}$/.test(traceId) || /^0+$/.test(traceId)) return false;
  return guard("trace", STORE_CREATE_FAILED_MESSAGE, async () => {
    const rows = await db
      .update(reviewRuns)
      .set({ traceId })
      .where(eq(reviewRuns.id, runId))
      .returning({ id: reviewRuns.id });
    return rows.length > 0;
  });
}

export interface RecordingOptions {
  db: Db;
  /** Wall clock in ms; a test seam. Latency never uses the replayed `t` values. */
  now?: () => number;
  /** Request receipt (ms since epoch); latency and `first_event_ms` count from here. */
  startedAtMs?: number;
  /** Called once after the terminal write attempt (`ok: false` when the store failed). */
  onPersisted?: (result: { ok: boolean }) => void;
}

/** Fixed-message error: driver errors carry SQL and values and never reach callers. */
export class RunStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunStoreError";
  }
}
export const STORE_READ_FAILED_MESSAGE = "The run could not be loaded.";
export const STORE_CREATE_FAILED_MESSAGE = "The run could not be created.";

const SQLSTATE = /^[0-9A-Z]{5}$/;
/** SQLSTATE from `err.cause.code` (Drizzle wraps the driver error) or `err.code`; nothing else. */
function errorCodeOf(err: unknown): string {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  for (const c of [e?.cause?.code, e?.code]) {
    if (typeof c === "string" && SQLSTATE.test(c)) return c;
  }
  return "unknown";
}

async function guard<T>(what: string, message: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof RunStoreError) throw err;
    console.error(`run store ${what} failed (${errorCodeOf(err)})`);
    throw new RunStoreError(message);
  }
}

const INT4_MAX = 2_147_483_647;
const i32 = (n: number): number => Math.min(INT4_MAX, Math.max(0, Math.trunc(n) || 0));
const USD_MAX = 9999.999999;
const usdClamp = (n: number): string => usd(Math.min(USD_MAX, Math.max(0, n || 0)));

/** Strips U+0000 and lone surrogates so a model-controlled string can never fail an insert. */
export function cleanString(s: string): string {
  return s.replaceAll("\u0000", "").toWellFormed();
}

/** Deep copy of JSON data with every string and key cleaned. */
export function cleanJson<T>(value: T): T {
  if (typeof value === "string") return cleanString(value) as T;
  if (Array.isArray(value)) return value.map((v) => cleanJson(v)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // defineProperty keeps a `__proto__` key as plain data instead of setting the prototype.
      Object.defineProperty(out, cleanString(k), {
        value: cleanJson(v),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out as T;
  }
  return value;
}

interface ToolAcc {
  seq: number;
  turn: number;
  tool: string;
  input: Record<string, unknown>;
  startedAt: Date;
  ok?: boolean;
  errorCode?: string | undefined;
  durationMs?: number;
  outputBytes?: number;
  truncated?: boolean;
}

type Finished = Extract<RunEvent, { type: "run.finished" }>;
type PrLoaded = Extract<RunEvent, { type: "pr.loaded" }>;
type ResultEvent = Extract<RunEvent, { type: "result" }>;
type UsageEvent = Extract<RunEvent, { type: "usage" }>;
type Outcome = Finished | { terminal: "cancelled" | "failed" };

interface Acc {
  outcome: Outcome;
  pr?: PrLoaded | undefined;
  result?: ResultEvent | undefined;
  usage?: UsageEvent | undefined;
  usageEvents: number;
  tools: Map<number, ToolAcc>;
  startMs: number;
  firstEventMs: number | null;
  endMs: number;
}

/** Tokens, cost and turns of the latest `usage` event: what a run without `run.finished` spent. */
function usageColumns(acc: Acc) {
  const u = acc.usage;
  return {
    turns: i32(acc.usageEvents),
    inputTokens: i32(u?.total.inputTokens ?? 0),
    outputTokens: i32(u?.total.outputTokens ?? 0),
    cacheReadTokens: i32(u?.total.cacheReadTokens ?? 0),
    cacheWriteTokens: i32(u?.total.cacheWriteTokens ?? 0),
    costUsd: usdClamp(u?.costUsd ?? 0),
  };
}

function baseColumns(acc: Acc) {
  const { pr, result } = acc;
  return {
    latencyMs: i32(acc.endMs - acc.startMs),
    firstEventMs: acc.firstEventMs,
    finishedAt: new Date(acc.endMs),
    ...(pr
      ? {
          headSha: pr.headSha,
          baseSha: pr.baseSha ?? null,
          repoPrivate: pr.repoPrivate ?? null,
          partial: pr.partial,
          skippedFiles: pr.skippedFiles.map(cleanString),
        }
      : {}),
    ...(result
      ? {
          result: cleanJson(result.result),
          riskScore: result.result.riskScore,
          summary: cleanString(result.result.summary),
          repaired: result.repaired,
        }
      : {}),
  };
}

function outcomeColumns(acc: Acc) {
  const o = acc.outcome;
  if ("type" in o) {
    return {
      status: o.status,
      errorCode: o.errorCode ?? null,
      errorMessage: o.errorMessage === undefined ? null : cleanString(o.errorMessage),
      turns: i32(o.turns),
      inputTokens: i32(o.usage.inputTokens),
      outputTokens: i32(o.usage.outputTokens),
      cacheReadTokens: i32(o.usage.cacheReadTokens),
      cacheWriteTokens: i32(o.usage.cacheWriteTokens),
      costUsd: usdClamp(o.costUsd),
      sdkCostUsd: o.sdkCostUsd === undefined ? null : usdClamp(o.sdkCostUsd),
    };
  }
  return {
    ...usageColumns(acc),
    status: o.terminal,
    errorCode: (o.terminal === "cancelled" ? "aborted" : "internal") satisfies RunErrorCode,
    errorMessage: o.terminal === "cancelled" ? CANCELLED_MESSAGE : PERSIST_FAILED_MESSAGE,
  };
}

/** Writes the terminal state. Children first, the run row last, each one atomic statement. */
async function persistTerminal(db: Db, runId: string, acc: Acc): Promise<void> {
  const { result, tools } = acc;
  if (result && result.result.comments.length > 0) {
    await db
      .insert(reviewComments)
      .values(
        result.result.comments.map((c, idx) => ({
          runId,
          idx,
          path: cleanString(c.path),
          line: i32(c.line),
          endLine: c.endLine === undefined ? null : i32(c.endLine),
          severity: c.severity,
          category: c.category,
          title: cleanString(c.title),
          body: cleanString(c.body),
          suggestion: c.suggestion === undefined ? null : cleanString(c.suggestion),
        })),
      )
      .onConflictDoNothing();
  }
  if (tools.size > 0) {
    await db
      .insert(toolCalls)
      .values(
        [...tools.values()]
          .sort((a, b) => a.seq - b.seq)
          .map((t) => ({
            runId,
            seq: i32(t.seq),
            turn: i32(t.turn),
            tool: cleanString(t.tool),
            input: cleanJson(t.input),
            ok: t.ok ?? false,
            errorCode:
              t.ok === undefined
                ? "incomplete"
                : t.errorCode === undefined
                  ? null
                  : cleanString(t.errorCode),
            durationMs: i32(t.durationMs ?? 0),
            outputBytes: i32(t.outputBytes ?? 0),
            truncated: t.truncated ?? false,
            startedAt: t.startedAt,
          })),
      )
      .onConflictDoNothing();
  }
  // Only a still-running row may be finalised, so a late write never overwrites a result.
  await db
    .update(reviewRuns)
    .set({ ...baseColumns(acc), ...outcomeColumns(acc) })
    .where(and(eq(reviewRuns.id, runId), eq(reviewRuns.status, "running")));
}

/** Fallback after a failed write: no orphan children, fixed message, spend still recorded. */
async function persistFailure(db: Db, runId: string, acc: Acc): Promise<void> {
  // Only while the run is still `running`: a finalised run keeps the children it already has.
  const stillRunning = sql`exists (select 1 from ${reviewRuns} where ${reviewRuns.id} = ${runId} and ${reviewRuns.status} = 'running')`;
  await db.delete(reviewComments).where(and(eq(reviewComments.runId, runId), stillRunning));
  await db.delete(toolCalls).where(and(eq(toolCalls.runId, runId), stillRunning));
  // A run that did finish keeps its real spend; a cancelled one keeps what `usage` showed.
  const spend = outcomeColumns(acc);
  await db
    .update(reviewRuns)
    .set({
      latencyMs: i32(acc.endMs - acc.startMs),
      firstEventMs: acc.firstEventMs,
      finishedAt: new Date(acc.endMs),
      ...spend,
      status: "failed",
      errorCode: "internal",
      errorMessage: PERSIST_FAILED_MESSAGE,
    })
    .where(and(eq(reviewRuns.id, runId), eq(reviewRuns.status, "running")));
}

/**
 * Passes events through and persists the run on the terminal event, before forwarding it. A store
 * failure is logged by SQLSTATE only; the stream still delivers the review. A stream that ends or
 * is cancelled without `run.finished` is stored as `cancelled` with the spend seen so far.
 */
export async function* withRecording(
  events: AsyncIterable<RunEvent>,
  runId: string,
  options: RecordingOptions,
): AsyncGenerator<RunEvent, void, undefined> {
  const now = options.now ?? Date.now;
  const startMs = options.startedAtMs ?? now();
  const tools = new Map<number, ToolAcc>();
  let firstEventMs: number | null = null;
  let pr: PrLoaded | undefined;
  let result: ResultEvent | undefined;
  let usage: UsageEvent | undefined;
  let usageEvents = 0;
  let saved = false;

  const save = async (outcome: Outcome) => {
    saved = true;
    const acc: Acc = {
      outcome,
      pr,
      result,
      usage,
      usageEvents,
      tools,
      startMs,
      firstEventMs,
      endMs: now(),
    };
    let ok = true;
    try {
      await persistTerminal(options.db, runId, acc);
    } catch (err) {
      ok = false;
      console.error(`run store write failed (${errorCodeOf(err)})`);
      try {
        await persistFailure(options.db, runId, acc);
      } catch {
        // The row stays `running`; the stale-reservation sweep reaps it (ADR-018).
      }
    }
    try {
      options.onPersisted?.({ ok });
    } catch {
      // A callback must not break the stream.
    }
  };

  try {
    for await (const e of events) {
      firstEventMs ??= i32(now() - startMs);
      switch (e.type) {
        case "pr.loaded":
          pr = e;
          break;
        case "result":
          result = e;
          break;
        case "usage":
          usage = e;
          usageEvents++;
          break;
        case "tool.started":
          tools.set(e.seq, {
            seq: e.seq,
            turn: e.turn,
            tool: e.tool,
            input: e.input,
            startedAt: new Date(now()),
          });
          break;
        case "tool.finished": {
          const t = tools.get(e.seq);
          if (t) {
            t.ok = e.ok;
            t.errorCode = e.errorCode;
            t.durationMs = e.durationMs;
            t.outputBytes = e.outputBytes;
            t.truncated = e.truncated;
          }
          break;
        }
        case "run.finished":
          await save(e);
          break;
        default:
          break;
      }
      yield e;
      if (saved) return;
    }
  } finally {
    // Source ended without a terminal event, threw, or the consumer cancelled.
    if (!saved) await save({ terminal: "cancelled" });
  }
}

const RUN_COLUMNS = {
  row: reviewRuns,
  commentCount: sql<number>`(select count(*)::int from ${reviewComments} where ${reviewComments.runId} = ${reviewRuns.id})`,
};

type RunRow = typeof reviewRuns.$inferSelect;

function summaryOf(row: RunRow, commentCount: number) {
  return {
    id: row.id,
    prUrl: row.prUrl,
    owner: row.owner,
    repo: row.repo,
    prNumber: row.prNumber,
    headSha: row.headSha,
    source: row.source,
    engine: row.engine,
    model: row.model,
    keySource: row.keySource,
    status: row.status,
    usage: {
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheWriteTokens: row.cacheWriteTokens,
    },
    riskScore: row.riskScore,
    commentCount,
    costUsd: Number(row.costUsd),
    latencyMs: row.latencyMs,
    createdAt: row.createdAt.toISOString(),
  };
}

/** A row that no longer matches the contract is skipped and logged without its content. */
function parseOrNull<T>(
  schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
  value: unknown,
): T | null {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  console.error("run store row failed schema validation");
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getRunSummary(id: string, db: Db): Promise<RunSummary | null> {
  if (!UUID.test(id)) return Promise.resolve(null);
  return guard("read", STORE_READ_FAILED_MESSAGE, () => readSummary(id, db));
}

async function readSummary(id: string, db: Db): Promise<RunSummary | null> {
  const [r] = await db.select(RUN_COLUMNS).from(reviewRuns).where(eq(reviewRuns.id, id)).limit(1);
  return r ? parseOrNull(RunSummary, summaryOf(r.row, r.commentCount)) : null;
}

export interface ListRunsOptions {
  /** 1..100, default 20. */
  limit?: number;
  /** Only runs created before this instant (keyset pagination on `created_at`). */
  before?: Date;
  source?: RunSource;
}

export function listRuns(options: ListRunsOptions, db: Db): Promise<RunSummary[]> {
  if (options.before && Number.isNaN(options.before.getTime())) {
    return Promise.reject(new RunStoreError("Invalid cursor."));
  }
  return guard("list", STORE_READ_FAILED_MESSAGE, () => readList(options, db));
}

async function readList(options: ListRunsOptions, db: Db): Promise<RunSummary[]> {
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 20)));
  const conds = [
    options.before ? lt(reviewRuns.createdAt, options.before) : undefined,
    options.source ? eq(reviewRuns.source, options.source) : undefined,
  ].filter((c) => c !== undefined);
  const rows = await db
    .select(RUN_COLUMNS)
    .from(reviewRuns)
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(desc(reviewRuns.createdAt), desc(reviewRuns.id))
    .limit(limit);
  return rows.flatMap((r) => {
    const s = parseOrNull(RunSummary, summaryOf(r.row, r.commentCount));
    return s ? [s] : [];
  });
}

export function getRunDetail(id: string, db: Db): Promise<RunDetail | null> {
  if (!UUID.test(id)) return Promise.resolve(null);
  return guard("read", STORE_READ_FAILED_MESSAGE, () => readDetail(id, db));
}

async function readDetail(id: string, db: Db): Promise<RunDetail | null> {
  const [r] = await db.select(RUN_COLUMNS).from(reviewRuns).where(eq(reviewRuns.id, id)).limit(1);
  if (!r) return null;
  const [calls, posts] = await Promise.all([
    db.select().from(toolCalls).where(eq(toolCalls.runId, id)).orderBy(toolCalls.seq),
    db.select().from(postedReviews).where(eq(postedReviews.runId, id)).limit(1),
  ]);
  const row = r.row;
  const post = posts[0];
  const detail = {
    ...summaryOf(row, r.commentCount),
    summary: row.summary,
    result: row.result,
    partial: row.partial,
    skippedFiles: row.skippedFiles,
    repaired: row.repaired,
    turns: row.turns,
    sdkCostUsd: row.sdkCostUsd === null ? null : Number(row.sdkCostUsd),
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    toolCalls: calls.map((c): ToolCallRecord => ({
      seq: c.seq,
      turn: c.turn,
      tool: c.tool,
      input: c.input as Record<string, unknown>,
      ok: c.ok,
      errorCode: c.errorCode,
      durationMs: c.durationMs,
      outputBytes: c.outputBytes,
      truncated: c.truncated,
      startedAt: c.startedAt.toISOString(),
    })),
    post: post
      ? ({
          status: post.status,
          headSha: post.headSha,
          commentIdxs: post.commentIdxs,
          githubReviewId: post.githubReviewId,
          htmlUrl: post.htmlUrl,
          error: post.error,
        } satisfies PostState)
      : null,
  };
  return parseOrNull(RunDetail, detail);
}
