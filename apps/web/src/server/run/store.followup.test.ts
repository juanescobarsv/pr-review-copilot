import { eq } from "drizzle-orm";
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import type { RunEvent } from "@prc/shared";
import { expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { reviewComments, reviewRuns, toolCalls } from "@/db/schema";
import { describeDb, withTestDb } from "@/db/test-db";
import { APP_TRACER_SCOPE } from "@/server/telemetry/tracer";
import { cleanJson, createRun, getRunDetail, setRunTraceId, withRecording } from "./store";
import { withRunSpans } from "./spans";
import { collect, couponEvents, from } from "./testing";

const input = {
  prUrl: "https://github.com/acme/shop/pull/7",
  owner: "acme",
  repo: "shop",
  prNumber: 7,
  source: "recorded",
  engine: "replay",
  model: "claude-haiku-5-5",
} as const;

/** A db whose tool_calls insert always fails. */
function failingToolInsert(db: Db): Db {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "insert") {
        return (table: unknown) =>
          table === toolCalls
            ? {
                values: () => ({
                  onConflictDoNothing: () => Promise.reject(new Error("boom")),
                }),
              }
            : (target.insert as (t: unknown) => unknown)(table);
      }
      const v = (target as unknown as Record<string | symbol, unknown>)[prop];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

it("keeps __proto__ keys as data", () => {
  const evil = JSON.parse('{"__proto__": {"polluted": true}, "a": {"__proto__": 1}}');
  const out = cleanJson(evil) as Record<string, unknown>;
  expect(Object.keys(out)).toEqual(["__proto__", "a"]);
  expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  expect(Object.hasOwn(out, "__proto__")).toBe(true);
  expect(JSON.stringify(out)).toBe(JSON.stringify(evil));
  expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
});

it("passes the run span's trace id to the callback", async () => {
  const memory = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: memory })],
  });
  const ids: string[] = [];
  await collect(
    withRunSpans(from(couponEvents()), provider.getTracer(APP_TRACER_SCOPE), Date.now, (id) =>
      ids.push(id),
    ),
  );
  const run = memory.getFinishedSpans().find((s) => s.name === "review.run");
  expect(ids).toEqual([run?.spanContext().traceId]);
  expect(ids[0]).toMatch(/^[0-9a-f]{32}$/);
});

describeDb("run store follow-ups", () => {
  it("a failing second recording of a finalised run keeps its children", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      const events = couponEvents(id);
      await collect(withRecording(from(events), id, { db }));
      const before = await raw.select().from(reviewComments).where(eq(reviewComments.runId, id));
      const toolsBefore = await raw.select().from(toolCalls).where(eq(toolCalls.runId, id));
      expect(before.length).toBeGreaterThan(0);
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      await collect(withRecording(from(events as RunEvent[]), id, { db: failingToolInsert(db) }));
      spy.mockRestore();
      expect((await getRunDetail(id, db))?.status).toBe("succeeded");
      expect(
        await raw.select().from(reviewComments).where(eq(reviewComments.runId, id)),
      ).toHaveLength(before.length);
      expect(await raw.select().from(toolCalls).where(eq(toolCalls.runId, id))).toHaveLength(
        toolsBefore.length,
      );
    });
  });

  it("sanitizes tool.finished.errorCode before the insert", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      const events = couponEvents(id).map((e): RunEvent => {
        return e.type === "tool.finished" && e.seq === 1
          ? { ...e, ok: false, errorCode: "bad\u0000code" }
          : e;
      });
      await collect(withRecording(from(events), id, { db }));
      const d = await getRunDetail(id, db);
      expect(d?.status).toBe("succeeded");
      expect(d?.toolCalls.find((c) => c.seq === 1)?.errorCode).toBe("badcode");
    });
  });

  it("setRunTraceId stores a valid trace id and rejects bad ones", async () => {
    await withTestDb(async (raw) => {
      const db = raw as unknown as Db;
      const id = await createRun(input, db);
      const trace = "0123456789abcdef0123456789abcdef";
      expect(await setRunTraceId(id, trace, db)).toBe(true);
      const [row] = await raw.select().from(reviewRuns).where(eq(reviewRuns.id, id));
      expect(row?.traceId).toBe(trace);
      expect(await setRunTraceId(id, "0".repeat(32), db)).toBe(false);
      expect(await setRunTraceId(id, "nothex", db)).toBe(false);
      expect(await setRunTraceId("not-a-uuid", trace, db)).toBe(false);
      expect(await setRunTraceId("44444444-4444-4444-8444-444444444444", trace, db)).toBe(false);
    });
  });
});
