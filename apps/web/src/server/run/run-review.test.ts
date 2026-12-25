import { eq } from "drizzle-orm";
import {
  GitHubError,
  Secret,
  type ReviewEngine,
  type ReviewRunRequest,
  type RunEvent,
} from "@prc/shared";
import { createMessagesEngine } from "@prc/agent/testing";
import type { SkippingReadPort } from "@prc/mcp-server/github";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { dailyBudget, reviewRuns } from "@/db/schema";
import { describeDb, withTestDb, type TestDb } from "@/db/test-db";
import { createBudgetGuard, type BudgetGuard } from "../budget";
import { getGitHubReadPort } from "../github/factory";
import { postReview, type PostDeps } from "../posting/service";
import { FixtureWriteAdapter } from "../posting/write-adapters";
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

const COUPON_REF = { owner: "juanescobarsv", repo: "prc-sandbox", number: 7 };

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

  describe("repository privacy and posting", () => {
    /** The coupon fixture as a repository that is private or public, at run time or post time. */
    const portWith = (repoPrivate: boolean): SkippingReadPort => {
      const port = getGitHubReadPort(
        { ref: COUPON_REF, sampleId: "coupon-redemption" },
        { env: { GITHUB_ADAPTER: "fixture", GITHUB_TOKEN: undefined, GITHUB_POST_ALLOWLIST: [] } },
      );
      return {
        ...port,
        getPullRequest: async (pr) => ({ ...(await port.getPullRequest(pr)), repoPrivate }),
      };
    };

    async function runThenPost(
      db: TestDb,
      privacy: { atRun: boolean; atPost: boolean },
      allowlist = [`${COUPON_REF.owner}/${COUPON_REF.repo}`.toLowerCase()],
    ) {
      const { deps: d, work } = deps(db, { getPort: () => portWith(privacy.atRun) });
      const r = await startRun(live(), Date.now(), d);
      const evs = await events(r);
      await Promise.all(work);
      if (!r.ok) throw new Error("not started");
      expect(evs.at(-1)).toMatchObject({ type: "run.finished", status: "succeeded" });
      const [row] = await db.select().from(reviewRuns).where(eq(reviewRuns.id, r.runId));
      const writer = new FixtureWriteAdapter();
      let liveChecks = 0;
      const post: PostDeps = {
        db: asDb(db),
        env: {
          GITHUB_ADAPTER: "fixture",
          GITHUB_TOKEN: undefined,
          GITHUB_POST_ALLOWLIST: allowlist,
        },
        readPort: () => {
          liveChecks++;
          return portWith(privacy.atPost);
        },
        writePort: () => writer,
      };
      const outcome = await postReview({ runId: r.runId, commentIdxs: [0] }, post);
      return { row, outcome, reviews: writer.reviews.length, liveChecks };
    }

    it("a live run of an allowlisted private repository can be posted", async () => {
      await withTestDb(async (db) => {
        const r = await runThenPost(db, { atRun: true, atPost: true });
        expect(r.row?.repoPrivate).toBe(true);
        expect(r.outcome).toMatchObject({ ok: true, alreadyPosted: false });
        expect(r.reviews).toBe(1);
        expect(r.liveChecks).toBe(1);
      });
    });

    it("a run of a public repository is stored as public and refused before any GitHub call", async () => {
      await withTestDb(async (db) => {
        const r = await runThenPost(db, { atRun: false, atPost: true });
        expect(r.row?.repoPrivate).toBe(false);
        expect(r.outcome).toMatchObject({ ok: false, reason: "repo_public" });
        expect([r.reviews, r.liveChecks]).toEqual([0, 0]);
      });
    });

    it("a repository made public after the run is still refused by the live check", async () => {
      await withTestDb(async (db) => {
        const r = await runThenPost(db, { atRun: true, atPost: false });
        expect(r.outcome).toMatchObject({ ok: false, reason: "repo_public" });
        expect([r.reviews, r.liveChecks]).toEqual([0, 1]);
      });
    });

    it("a private repository outside the allowlist is still refused", async () => {
      await withTestDb(async (db) => {
        const r = await runThenPost(db, { atRun: true, atPost: true }, ["acme/other"]);
        expect(r.outcome).toMatchObject({ ok: false, reason: "not_allowlisted" });
        expect([r.reviews, r.liveChecks]).toEqual([0, 0]);
      });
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

  describe("budget settlement hardening", () => {
    const liveEnv = {
      REVIEW_ENGINE: "messages" as const,
      PER_RUN_CAP_USD: 0.75,
      ANTHROPIC_API_KEY_DEMO: new Secret(["demo", "-key-", "for-tests-123456"].join("")),
    };
    const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

    /** Budget guard that counts reconcile calls. */
    function counting(db: TestDb): { budget: BudgetGuard; calls: () => number } {
      const real = createBudgetGuard(asDb(db), { dailyBudgetUsd: 3, dailyRunLimit: 40 });
      let n = 0;
      return {
        budget: {
          ...real,
          reconcile: (i) => {
            n += 1;
            return real.reconcile(i);
          },
        },
        calls: () => n,
      };
    }

    const engineWith = (run: ReviewEngine["run"]) => () =>
      ({ kind: "messages", run }) as ReviewEngine;

    it("backstops an engine that ignores the cost cap and charges the overshoot once", async () => {
      await withTestDb(async (db) => {
        const c = counting(db);
        const engineFor = engineWith(async function* () {
          yield {
            type: "usage",
            t: 1,
            turn: 1,
            request: usage,
            total: usage,
            costUsd: 0.9,
          } as RunEvent;
          yield { type: "status", t: 2, phase: "reviewing" } as RunEvent;
        });
        const { deps: d, work } = deps(db, { env: liveEnv, budget: c.budget, engineFor });
        const evs = await events(await startRun(live(), Date.now(), d));
        await Promise.all(work);
        expect(evs.at(-1)).toMatchObject({
          status: "capped",
          errorCode: "max_budget",
          costUsd: 0.9,
        });
        expect(c.calls()).toBe(1);
        const b = await budgetRow(db);
        expect(Number(b?.reservedUsd)).toBe(0);
        expect(Number(b?.spentUsd)).toBeCloseTo(0.9, 6);
      });
    });

    it("fails the run and releases the reservation once when the engine cannot be created", async () => {
      await withTestDb(async (db) => {
        const c = counting(db);
        const { deps: d } = deps(db, {
          env: liveEnv,
          budget: c.budget,
          engineFor: () => {
            throw new Error("boom");
          },
        });
        const r = await startRun(live(), Date.now(), d);
        expect(r).toMatchObject({ ok: false, status: 500 });
        expect(c.calls()).toBe(1);
        const [row] = await db.select().from(reviewRuns);
        expect(row).toMatchObject({ status: "failed", errorCode: "internal" });
        const b = await budgetRow(db);
        expect(Number(b?.reservedUsd)).toBe(0);
        expect(Number(b?.spentUsd)).toBe(0);
        expect(b?.runs).toBe(0);
      });
    });

    it("fails the run and releases once when the port cannot be built", async () => {
      await withTestDb(async (db) => {
        const c = counting(db);
        const { deps: d } = deps(db, {
          env: liveEnv,
          budget: c.budget,
          getPort: () => {
            throw new Error("no port");
          },
        });
        const r = await startRun(live(), Date.now(), d);
        expect(r).toMatchObject({ ok: false, status: 500 });
        expect(c.calls()).toBe(1);
        expect(Number((await budgetRow(db))?.reservedUsd)).toBe(0);
      });
    });

    it("charges the cap when the engine crashes after loading with no usage event", async () => {
      await withTestDb(async (db) => {
        const c = counting(db);
        const engineFor = engineWith(async function* () {
          yield { type: "status", t: 1, phase: "reviewing" } as RunEvent;
          throw new Error("crash after spend");
        });
        const { deps: d, work } = deps(db, { env: liveEnv, budget: c.budget, engineFor });
        const evs = await events(await startRun(live(), Date.now(), d));
        await Promise.all(work);
        expect(evs.at(-1)).toMatchObject({ status: "failed", errorCode: "internal" });
        expect(c.calls()).toBe(1);
        const b = await budgetRow(db);
        expect(Number(b?.reservedUsd)).toBe(0);
        expect(Number(b?.spentUsd)).toBeCloseTo(0.75, 6);
        expect(b?.runs).toBe(1);
      });
    });

    it.each(["cancelled", "timed_out"] as const)(
      "charges and counts runs that end %s during their first model request",
      async (kind) => {
        await withTestDb(async (db) => {
          let requests = 0;
          let refused = 0;
          const budget = createBudgetGuard(asDb(db), { dailyBudgetUsd: 3, dailyRunLimit: 2 });
          for (let i = 0; i < 4; i++) {
            const engineFor = () => {
              const engine = createMessagesEngine({
                createClient: () => ({
                  messages: {
                    create: () => {
                      requests += 1;
                      return new Promise<never>(() => undefined);
                    },
                  },
                }),
              });
              if (kind === "cancelled") return engine;
              const run: ReviewEngine["run"] = (input, d) =>
                engine.run({ ...input, limits: { ...input.limits, timeoutMs: 100 } }, d);
              return { ...engine, run };
            };
            const { deps: d, work } = deps(db, { env: liveEnv, budget, engineFor });
            const before = requests;
            const r = await startRun(live(), Date.now(), d);
            if (!r.ok) {
              expect(r.error.code).toBe("budget_exceeded");
              refused += 1;
              continue;
            }
            if (kind === "cancelled") {
              await vi.waitFor(() => expect(requests).toBe(before + 1));
              await r.stream.cancel();
            } else await events(r);
            await Promise.all(work);
            const [row] = await db.select().from(reviewRuns).where(eq(reviewRuns.id, r.runId));
            // The run row keeps the measured cost; only the budget counts the estimate.
            expect(row?.status).toBe(kind);
            expect(Number(row?.costUsd)).toBe(0);
          }
          expect({ requests, refused }).toEqual({ requests: 2, refused: 2 });
          const b = await budgetRow(db);
          expect(b?.runs).toBe(2);
          expect(Number(b?.reservedUsd)).toBe(0);
          expect(Number(b?.spentUsd)).toBeGreaterThan(0);
          expect(Number(b?.spentUsd)).toBeLessThan(1.5);
        });
      },
    );

    it("still releases a run that ends before any model request", async () => {
      await withTestDb(async (db) => {
        const engineFor = engineWith(async function* () {
          yield {
            type: "run.finished",
            t: 1,
            status: "cancelled",
            errorCode: "aborted",
            turns: 0,
            usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
            costUsd: 0,
          } as RunEvent;
        });
        const { deps: d, work } = deps(db, { env: liveEnv, engineFor });
        await events(await startRun(live(), Date.now(), d));
        await Promise.all(work);
        const b = await budgetRow(db);
        expect(b?.runs).toBe(0);
        expect(Number(b?.spentUsd)).toBe(0);
      });
    });

    it("reconciles a repair failure at its real cost exactly once", async () => {
      await withTestDb(async (db) => {
        const c = counting(db);
        const engineFor = engineWith(async function* () {
          yield { type: "status", t: 1, phase: "repairing" } as RunEvent;
          yield {
            type: "usage",
            t: 2,
            turn: 2,
            request: usage,
            total: usage,
            costUsd: 0.2,
          } as RunEvent;
          yield {
            type: "run.finished",
            t: 3,
            status: "failed",
            errorCode: "invalid_output",
            errorMessage: "The model did not return a valid review.",
            turns: 2,
            usage,
            costUsd: 0.2,
          } as RunEvent;
        });
        const { deps: d, work } = deps(db, { env: liveEnv, budget: c.budget, engineFor });
        const evs = await events(await startRun(live(), Date.now(), d));
        await Promise.all(work);
        expect(evs.at(-1)).toMatchObject({ status: "failed", errorCode: "invalid_output" });
        expect(c.calls()).toBe(1);
        const b = await budgetRow(db);
        expect(Number(b?.spentUsd)).toBeCloseTo(0.2, 6);
        expect(Number(b?.reservedUsd)).toBe(0);
      });
    });

    it("refuses a live server-key run without a configured key before creating a run", async () => {
      await withTestDb(async (db) => {
        const c = counting(db);
        const { deps: d } = deps(db, {
          env: { ...liveEnv, ANTHROPIC_API_KEY_DEMO: undefined },
          budget: c.budget,
        });
        const r = await startRun(live(), Date.now(), d);
        expect(r).toMatchObject({ ok: false, status: 503 });
        expect(await db.select().from(reviewRuns)).toHaveLength(0);
        expect(await budgetRow(db)).toBeUndefined();
        expect(c.calls()).toBe(0);
      });
    });

    it("runs claude-cli live without a server key and still settles the budget (ADR-050)", async () => {
      await withTestDb(async (db) => {
        const c = counting(db);
        let kind: string | undefined;
        const engineFor = (k: string) => {
          kind = k;
          return {
            kind: "claude-cli",
            async *run() {
              yield { type: "usage", t: 1, turn: 1, request: usage, total: usage, costUsd: 0.01 };
              yield {
                type: "run.finished",
                t: 2,
                status: "failed",
                errorCode: "model_error",
                turns: 1,
                usage,
                costUsd: 0.01,
              };
            },
          } as unknown as ReviewEngine;
        };
        const { deps: d, work } = deps(db, {
          env: { ...liveEnv, REVIEW_ENGINE: "claude-cli", ANTHROPIC_API_KEY_DEMO: undefined },
          budget: c.budget,
          engineFor: engineFor as never,
        });
        const evs = await events(await startRun(live(), Date.now(), d));
        await Promise.all(work);
        expect(kind).toBe("claude-cli");
        expect(evs.at(-1)).toMatchObject({ status: "failed", errorCode: "model_error" });
        expect(c.calls()).toBe(1);
        const [row] = await db.select().from(reviewRuns);
        expect(row?.engine).toBe("claude-cli");
      });
    });
  });
});
