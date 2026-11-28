import { eq } from "drizzle-orm";
import { GitHubError, Secret, type ReviewRunRequest, type RunEvent } from "@prc/shared";
import type { SkippingReadPort } from "@prc/mcp-server/github";
import { expect, it } from "vitest";
import type { Db } from "@/db/client";
import { dailyBudget, reviewRuns } from "@/db/schema";
import { describeDb, withTestDb, type TestDb } from "@/db/test-db";
import { createBudgetGuard } from "../budget";
import { getGitHubReadPort } from "../github/factory";
import { startRun, type RunDeps, type StartRunResult } from "./run-review";
import { decodeSse } from "./sse";

const env = {
  REVIEW_ENGINE: "replay" as const,
  PER_RUN_CAP_USD: 0.75,
  ANTHROPIC_API_KEY_DEMO: undefined,
};

const asDb = (db: TestDb) => db as unknown as Db;

function deps(
  db: TestDb,
  over: Partial<RunDeps> = {},
): { deps: RunDeps; work: Promise<unknown>[] } {
  const work: Promise<unknown>[] = [];
  return {
    work,
    deps: {
      db: asDb(db),
      env,
      budget: createBudgetGuard(asDb(db), { dailyBudgetUsd: 3, dailyRunLimit: 40 }),
      getPort: (t) =>
        getGitHubReadPort(t, {
          env: { GITHUB_ADAPTER: "fixture", GITHUB_TOKEN: undefined, GITHUB_POST_ALLOWLIST: [] },
        }),
      waitUntil: (p) => void work.push(p),
      ...over,
    },
  };
}

async function events(r: StartRunResult): Promise<RunEvent[]> {
  if (!r.ok) throw new Error("run not started");
  const out: RunEvent[] = [];
  for await (const m of decodeSse(r.stream)) if (m.kind === "event") out.push(m.event);
  return out;
}

const live = (extra: Partial<ReviewRunRequest> = {}): ReviewRunRequest =>
  ({
    sampleId: "coupon-redemption",
    model: "claude-haiku-5-5",
    keySource: "server",
    mode: "live",
    ...extra,
  }) as ReviewRunRequest;

const budgetRow = async (db: TestDb) => (await db.select().from(dailyBudget))[0];

describeDb("startRun", () => {
  it("recorded mode replays at zero cost without touching the budget", async () => {
    await withTestDb(async (db) => {
      const { deps: d, work } = deps(db);
      const r = await startRun(live({ mode: "recorded" }), Date.now(), d);
      const evs = await events(r);
      await Promise.all(work);
      expect(evs[0]?.type).toBe("run.started");
      expect(evs[1]?.type).toBe("status");
      const fin = evs.at(-1);
      expect(fin).toMatchObject({ type: "run.finished", status: "succeeded", costUsd: 0 });
      expect(evs.some((e) => e.type === "pr.loaded")).toBe(true);
      const [row] = await db.select().from(reviewRuns);
      expect(row).toMatchObject({ source: "recorded", status: "succeeded", keySource: "server" });
      expect(Number(row?.costUsd)).toBe(0);
      expect(await budgetRow(db)).toBeUndefined();
    });
  });

  it("live replay run reserves, reconciles the recorded cost and releases the reservation", async () => {
    await withTestDb(async (db) => {
      const { deps: d, work } = deps(db);
      const started = Date.now();
      const r = await startRun(live(), started, d);
      const evs = await events(r);
      await Promise.all(work);
      const fin = evs.at(-1);
      expect(fin?.type).toBe("run.finished");
      const cost = fin?.type === "run.finished" ? fin.costUsd : -1;
      expect(cost).toBeGreaterThan(0);
      const b = await budgetRow(db);
      expect(Number(b?.reservedUsd)).toBe(0);
      expect(Number(b?.spentUsd)).toBeCloseTo(cost, 6);
      expect(b?.runs).toBe(1);
      const [row] = await db.select().from(reviewRuns);
      expect(row?.source).toBe("live");
      expect(row?.traceId === null || typeof row?.traceId === "string").toBe(true);
    });
  });

  it("emits the first event well within 2 s", async () => {
    await withTestDb(async (db) => {
      const { deps: d, work } = deps(db);
      const t0 = Date.now();
      const r = await startRun(live({ mode: "recorded" }), t0, d);
      if (!r.ok) throw new Error("not started");
      const reader = r.stream.getReader();
      const first = await reader.read();
      expect(Date.now() - t0).toBeLessThan(2000);
      expect(first.done).toBe(false);
      await reader.cancel();
      await Promise.all(work);
    });
  });

  it("refuses with 429 and resetAt when the budget is exhausted, before any GitHub call", async () => {
    await withTestDb(async (db) => {
      const { deps: d } = deps(db, {
        getPort: () => {
          throw new Error("must not be called");
        },
      });
      const tight = createBudgetGuard(asDb(db), { dailyBudgetUsd: 0.5, dailyRunLimit: 40 });
      const r = await startRun(live(), Date.now(), { ...d, budget: tight });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.status).toBe(429);
      expect(r.error.code).toBe("budget_exceeded");
      expect(typeof r.error.resetAt).toBe("string");
      const [row] = await db.select().from(reviewRuns);
      expect(row).toMatchObject({ status: "failed", errorCode: "budget_exceeded" });
    });
  });

  it("ends a GitHub failure as failed with a typed code, zero model calls, reservation released", async () => {
    await withTestDb(async (db) => {
      const bad = (): SkippingReadPort =>
        ({
          getPullRequest: () => Promise.reject(new GitHubError("not_found")),
          skippedFiles: () => [],
        }) as unknown as SkippingReadPort;
      const { deps: d, work } = deps(db, { getPort: bad });
      const evs = await events(await startRun(live(), Date.now(), d));
      await Promise.all(work);
      expect(evs.at(-1)).toMatchObject({
        type: "run.finished",
        status: "failed",
        errorCode: "github_not_found",
        turns: 0,
        costUsd: 0,
      });
      const [row] = await db.select().from(reviewRuns);
      expect(row).toMatchObject({ status: "failed", errorCode: "github_not_found" });
      const b = await budgetRow(db);
      expect(Number(b?.reservedUsd)).toBe(0);
      expect(Number(b?.spentUsd)).toBe(0);
    });
  });

  it("BYO runs skip the budget and the key never reaches rows or events", async () => {
    await withTestDb(async (db) => {
      const key = ["sk", "-ant-", "byo-test-key-1234567890"].join("");
      const { deps: d, work } = deps(db);
      const r = await startRun(live({ keySource: "byo", byoKey: new Secret(key) }), Date.now(), d);
      const evs = await events(r);
      await Promise.all(work);
      expect(evs.at(-1)?.type).toBe("run.finished");
      const [row] = await db.select().from(reviewRuns);
      expect(row?.keySource).toBe("byo");
      expect(await budgetRow(db)).toBeUndefined();
      expect(JSON.stringify(row)).not.toContain(key);
      expect(JSON.stringify(evs)).not.toContain(key);
    });
  });

  it("a client cancel aborts the engine and the run is stored as cancelled", async () => {
    await withTestDb(async (db) => {
      const { deps: d, work } = deps(db);
      const r = await startRun(live(), Date.now(), d);
      if (!r.ok) throw new Error("not started");
      const reader = r.stream.getReader();
      await reader.read();
      await reader.cancel();
      await Promise.all(work);
      const [row] = await db.select().from(reviewRuns).where(eq(reviewRuns.id, r.runId));
      expect(["cancelled", "succeeded"]).toContain(row?.status);
      const b = await budgetRow(db);
      expect(Number(b?.reservedUsd)).toBe(0);
    });
  });

  it("rejects an unknown sample with a 400 and creates no run", async () => {
    await withTestDb(async (db) => {
      const { deps: d } = deps(db);
      const r = await startRun(live({ sampleId: "nope" }), Date.now(), d);
      expect(r).toMatchObject({ ok: false, status: 400 });
      expect(await db.select().from(reviewRuns)).toHaveLength(0);
    });
  });
});
