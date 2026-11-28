import { inspect } from "node:util";
import { eq } from "drizzle-orm";
import type { RunEvent } from "@prc/shared";
import { expect, it, vi, type MockInstance } from "vitest";
import type { Db } from "@/db/client";
import { reviewComments, reviewRuns, toolCalls } from "@/db/schema";
import { describeDb, withTestDb } from "@/db/test-db";
import {
  PERSIST_FAILED_MESSAGE,
  RunStoreError,
  STORE_CREATE_FAILED_MESSAGE,
  STORE_READ_FAILED_MESSAGE,
  createRun,
  getRunDetail,
  getRunSummary,
  listRuns,
  withRecording,
} from "./store";
import { MAX_SSE_DATA_CHARS, toSseStream } from "./sse";
import { collect, couponEvents, from } from "./testing";

/** Every argument of every call, with Error objects expanded (message, cause, stack). */
const logText = (spy: MockInstance): string =>
  spy.mock.calls
    .flat()
    .map((a) => (typeof a === "string" ? a : inspect(a, { depth: 6 })))
    .join(" ");

const input = {
  prUrl: "https://github.com/acme/shop/pull/7",
  owner: "acme",
  repo: "shop",
  prNumber: 7,
  source: "recorded",
  engine: "replay",
  model: "claude-haiku-5-5",
} as const;

type Usage = Extract<RunEvent, { type: "usage" }>;
const firstUsage = (events: RunEvent[]) => events.find((e) => e.type === "usage") as Usage;
const untilFirstUsage = (events: RunEvent[]) =>
  events.slice(0, events.findIndex((e) => e.type === "usage") + 1);

/** A db whose tool_calls insert fails the way a driver would: SQL text in the message. */
function failingToolInsert(db: Db): Db {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "insert") {
        return (table: unknown) =>
          table === toolCalls
            ? {
                values: () => ({
                  onConflictDoNothing: () =>
                    Promise.reject(
                      Object.assign(new Error("insert into tool_calls values ('secret-value')"), {
                        cause: { code: "22001" },
                      }),
                    ),
                }),
              }
            : (target.insert as (t: unknown) => unknown)(table);
      }
      const v = (target as unknown as Record<string | symbol, unknown>)[prop];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

describeDb("run store hardening", () => {
  it("keeps spend and first_event_ms when the stream is cancelled", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      const partial = untilFirstUsage(couponEvents(id));
      const u = firstUsage(partial);
      const gen = withRecording(from(partial), id, { db, now: () => 5000, startedAtMs: 4000 });
      await collect(gen); // source ends without run.finished
      const [row] = await raw.select().from(reviewRuns).where(eq(reviewRuns.id, id));
      expect(row).toMatchObject({
        status: "cancelled",
        turns: 1,
        inputTokens: u.total.inputTokens,
        outputTokens: u.total.outputTokens,
        cacheReadTokens: u.total.cacheReadTokens,
        cacheWriteTokens: u.total.cacheWriteTokens,
        firstEventMs: 1000,
        latencyMs: 1000,
      });
      expect(Number(row?.costUsd)).toBeCloseTo(u.costUsd, 6);
    });
  });

  it("keeps spend, removes orphan children and logs only SQLSTATE on a failed write", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      const events = couponEvents(id);
      const fin = events.at(-1) as Extract<RunEvent, { type: "run.finished" }>;
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      const persisted = vi.fn();
      await collect(
        withRecording(from(events), id, { db: failingToolInsert(db), onPersisted: persisted }),
      );
      expect(persisted).toHaveBeenCalledWith({ ok: false });
      const [row] = await raw.select().from(reviewRuns).where(eq(reviewRuns.id, id));
      expect(row).toMatchObject({
        status: "failed",
        errorCode: "internal",
        errorMessage: PERSIST_FAILED_MESSAGE,
        inputTokens: fin.usage.inputTokens,
        cacheReadTokens: fin.usage.cacheReadTokens,
        turns: fin.turns,
      });
      expect(Number(row?.costUsd)).toBeCloseTo(fin.costUsd, 6);
      expect(await raw.select().from(reviewComments).where(eq(reviewComments.runId, id))).toEqual(
        [],
      );
      const logged = logText(spy);
      expect(logged).toContain("22001");
      expect(logged).not.toMatch(/secret-value|insert into/i);
      spy.mockRestore();
    });
  });

  it("keeps spend when an unframeable event ends the SSE stream", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      const partial = untilFirstUsage(couponEvents(id));
      const u = firstUsage(partial);
      const bad = {
        type: "status",
        t: 9,
        phase: "loading",
        message: "x".repeat(MAX_SSE_DATA_CHARS),
      } as RunEvent;
      const persisted = new Promise<{ ok: boolean }>((resolve) => {
        const events = withRecording(from([...partial, bad, ...couponEvents(id).slice(-1)]), id, {
          db,
          onPersisted: resolve,
        });
        void (async () => {
          const reader = toSseStream(events).getReader();
          while (!(await reader.read()).done);
        })();
      });
      expect(await persisted).toEqual({ ok: true });
      const [row] = await raw.select().from(reviewRuns).where(eq(reviewRuns.id, id));
      expect(row?.status).toBe("cancelled");
      expect(row?.inputTokens).toBe(u.total.inputTokens);
      expect(Number(row?.costUsd)).toBeCloseTo(u.costUsd, 6);
    });
  });

  it("persists the row before the consumer receives run.finished", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      let statusAtDelivery = "";
      let comments = -1;
      for await (const e of withRecording(from(couponEvents(id)), id, { db })) {
        if (e.type === "run.finished") {
          const [row] = await raw.select().from(reviewRuns).where(eq(reviewRuns.id, id));
          statusAtDelivery = row?.status ?? "";
          comments = (await raw.select().from(reviewComments).where(eq(reviewComments.runId, id)))
            .length;
        }
      }
      expect(statusAtDelivery).toBe("succeeded");
      expect(comments).toBeGreaterThan(0);
    });
  });

  it("measures latency from startedAtMs with exact values", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      await collect(
        withRecording(from(couponEvents(id)), id, { db, now: () => 10_250, startedAtMs: 10_000 }),
      );
      const [row] = await raw.select().from(reviewRuns).where(eq(reviewRuns.id, id));
      expect(row?.latencyMs).toBe(250);
      expect(row?.firstEventMs).toBe(250);
    });
  });

  it("sanitizes model-controlled strings and ints so the review is still stored", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      const events = couponEvents(id).map((e): RunEvent => {
        if (e.type === "tool.started") return { ...e, input: { p: "a\u0000b\ud800c" } };
        if (e.type === "result") {
          const [c, ...rest] = e.result.comments;
          return {
            ...e,
            result: {
              ...e.result,
              summary: "sum\u0000mary",
              comments: c ? [{ ...c, body: "bo\u0000dy\udfff", line: 3_000_000_000 }, ...rest] : [],
            },
          };
        }
        return e;
      });
      await collect(withRecording(from(events), id, { db }));
      const d = await getRunDetail(id, db);
      expect(d?.status).toBe("succeeded");
      expect(d?.summary).toBe("summary");
      expect(d?.toolCalls[0]?.input).toEqual({ p: "ab�c".replace("�", "�") });
      const rows = await raw.select().from(reviewComments).where(eq(reviewComments.runId, id));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0]?.line).toBe(2_147_483_647);
      expect(rows[0]?.body).toBe("body�");
    });
  });

  it("maps driver errors to fixed messages and handles bad inputs", async () => {
    const broken = new Proxy(
      {},
      {
        get() {
          throw Object.assign(new Error("select secret-value from review_runs"), {
            cause: { code: "08006" },
          });
        },
      },
    ) as unknown as Db;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const uuid = "33333333-3333-4333-8333-333333333333";
    await expect(createRun(input, broken)).rejects.toThrow(STORE_CREATE_FAILED_MESSAGE);
    await expect(getRunDetail(uuid, broken)).rejects.toThrow(STORE_READ_FAILED_MESSAGE);
    await expect(getRunSummary(uuid, broken)).rejects.toThrow(RunStoreError);
    await expect(listRuns({}, broken)).rejects.toThrow(STORE_READ_FAILED_MESSAGE);
    await expect(listRuns({ before: new Date("x") }, broken)).rejects.toThrow("Invalid cursor.");
    const logged = logText(spy);
    expect(logged).toContain("08006");
    expect(logged).not.toMatch(/secret-value|review_runs/);
    spy.mockRestore();
  });

  it("returns null and logs no row content for a row that fails the schema", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      await raw.update(reviewRuns).set({ model: "SECRET-MODEL" }).where(eq(reviewRuns.id, id));
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await getRunDetail(id, db)).toBeNull();
      expect(await getRunSummary(id, db)).toBeNull();
      expect(await listRuns({}, db)).toEqual([]);
      expect(spy).toHaveBeenCalled();
      expect(logText(spy)).not.toContain("SECRET-MODEL");
      spy.mockRestore();
    });
  });

  it("calls onPersisted once on success", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      const cb = vi.fn();
      await collect(withRecording(from(couponEvents(id)), id, { db, onPersisted: cb }));
      expect(cb).toHaveBeenCalledExactlyOnceWith({ ok: true });
    });
  });
});
