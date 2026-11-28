import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  EvalCase,
  EvalRunSummary,
  Secret,
  type ReviewEngine,
  type ReviewEngineDeps,
  type ReviewEngineInput,
  type RunEvent,
} from "@prc/shared";
import { loadDataset, REPO_ROOT } from "./dataset.js";
import {
  collectRun,
  engineFactory,
  fixtureTarget,
  recordingsResolver,
  runEval,
  type FixtureTarget,
  type RunEvalOptions,
} from "./runner.js";

const RECORDINGS = join(REPO_ROOT, "apps/web/src/server/samples/recordings");
const SHA = "0123456789abcdef0123456789abcdef01234567";
const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

function finished(over: Partial<Extract<RunEvent, { type: "run.finished" }>> = {}): RunEvent {
  return { type: "run.finished", t: 1, status: "succeeded", turns: 1, usage, costUsd: 0, ...over };
}

const okResult: RunEvent = {
  type: "result",
  t: 1,
  repaired: false,
  result: { summary: "Fine.", riskScore: 5, comments: [] },
};

/** Engine whose n-th call (0-based) yields `script(n)`. */
function scripted(script: (call: number, input: ReviewEngineInput) => RunEvent[]) {
  let calls = 0;
  const inputs: ReviewEngineInput[] = [];
  const engine: ReviewEngine = {
    kind: "agent-sdk",
    async *run(input: ReviewEngineInput, deps: ReviewEngineDeps) {
      void deps;
      inputs.push(input);
      const n = calls++;
      for (const e of script(n, input)) yield e;
    },
  };
  return { engine, inputs, calls: () => calls };
}

function fakeCase(id: string, over: Record<string, unknown> = {}): EvalCase {
  return EvalCase.parse({
    id,
    pr: { number: 1, title: "PR", body: null },
    flags: { sample: false, smoke: true, sandbox: false },
    labels: [],
    kind: "clean",
    ...over,
  });
}

const fakeTarget = async (): Promise<FixtureTarget> => ({
  github: {} as FixtureTarget["github"],
  pr: { owner: "o", repo: "r", number: 1 },
  headSha: SHA,
});

function options(over: Partial<RunEvalOptions>): RunEvalOptions {
  return {
    cases: [fakeCase("c1")],
    trials: 1,
    model: "claude-haiku-5-5",
    engineKind: "agent-sdk",
    engineFor: () => scripted(() => [okResult, finished()]).engine,
    targetFor: fakeTarget,
    datasetVersion: "v1",
    promptVersion: "test",
    maxUsd: 1,
    apiKey: new Secret("sk-test-runner"),
    sleep: async () => undefined,
    clock: () => new Date("2026-11-27T00:00:00.000Z"),
    ...over,
  };
}

describe("runEval end to end with the ReplayEngine on the coupon case", () => {
  it("scores the synthetic recording through createEngine and the fixture adapter", async () => {
    const dataset = await loadDataset({ subset: "smoke" });
    const coupon = dataset.cases.filter((c) => c.id === "coupon-redemption");
    expect(coupon).toHaveLength(1);

    const outcome = await runEval({
      cases: coupon,
      trials: 2,
      model: "claude-haiku-5-5",
      engineKind: "replay",
      engineFor: engineFactory("replay", RECORDINGS),
      targetFor: (c) => fixtureTarget(dataset.dir, c.id),
      datasetVersion: dataset.version,
      promptVersion: "replay",
      maxUsd: 0.5,
    });

    expect(outcome.stopped).toBe(false);
    const summary = EvalRunSummary.parse(outcome.summary);
    expect(summary).toMatchObject({ engine: "replay", synthetic: true, cases: 1, trials: 2 });
    expect(summary.results).toHaveLength(2);
    for (const r of summary.results) {
      expect(r).toMatchObject({
        caseId: "coupon-redemption",
        status: "succeeded",
        validOutput: true,
        labelsTotal: 3,
        labelsMatched: 3,
        criticalMatched: 1,
        predictions: 3,
        truePositives: 3,
        majorOrCritical: 2,
        riskScore: 82,
        costUsd: 0.001717,
        sdkCostUsd: null,
        errorCode: null,
      });
      expect(r.missedLabelIds).toEqual([]);
    }
    expect(summary.metrics).toMatchObject({
      recall: 1,
      precision: 1,
      f1: 1,
      criticalRecall: 1,
      validOutputRate: 1,
      noRepairRate: 1,
      criticalRisk60Plus: { count: 2, total: 2 },
    });
    // Pooled over both trials: 9200 cache reads / (4200 + 9200 + 3600) prompt tokens, twice.
    expect(summary.metrics.cacheReadShare).toBeCloseTo(9200 / 17000, 10);
    // Replay spends nothing: the recorded cost is reported but never metered against the cap.
    expect(outcome.totalCostUsd).toBe(0);
    expect(outcome.reportedCostUsd).toBeCloseTo(2 * 0.001717, 10);
  });

  it("gives the engine the fixture port, PR ref and head SHA of the case", async () => {
    const dataset = await loadDataset({ subset: "smoke" });
    const target = await fixtureTarget(dataset.dir, "coupon-redemption");
    const s = scripted(() => [okResult, finished()]);
    await runEval(
      options({
        cases: dataset.cases.filter((c) => c.id === "coupon-redemption"),
        engineFor: () => s.engine,
        targetFor: () => Promise.resolve(target),
      }),
    );
    expect(s.inputs[0]).toMatchObject({ pr: target.pr, headSha: target.headSha });
    expect(target.headSha).toMatch(/^[0-9a-f]{40}$/);
    const files = await target.github.listChangedFiles(target.pr, target.headSha);
    expect(files.map((f) => f.filename)).toContain("src/coupons/repository.ts");
  });

  it("fails as engine_unavailable without a recording for the case or the model", async () => {
    const resolve = recordingsResolver(RECORDINGS);
    const pr = { owner: "o", repo: "r", number: 7 };
    expect(
      await resolve({ pr, headSha: SHA, model: "claude-haiku-5-5", sampleId: "coupon-redemption" }),
    ).not.toBeNull();
    expect(
      await resolve({
        pr,
        headSha: SHA,
        model: "claude-sonnet-5-5",
        sampleId: "coupon-redemption",
      }),
    ).toBeNull();
    expect(
      await resolve({ pr, headSha: SHA, model: "claude-haiku-5-5", sampleId: "nope" }),
    ).toBeNull();
    expect(await resolve({ pr, headSha: SHA, model: "claude-haiku-5-5" })).toBeNull();
    expect(
      await resolve({ pr, headSha: SHA, model: "claude-haiku-5-5", sampleId: "../samples" }),
    ).toBeNull();

    const outcome = await runEval(
      options({
        cases: [fakeCase("no-recording")],
        engineKind: "replay",
        engineFor: engineFactory("replay", RECORDINGS),
      }),
    );
    expect(outcome.summary?.results[0]).toMatchObject({
      status: "failed",
      validOutput: false,
      errorCode: "engine_unavailable",
    });
  });
});

const collectBase = {
  target: {
    github: {} as FixtureTarget["github"],
    pr: { owner: "o", repo: "r", number: 1 },
    headSha: SHA,
  },
  runId: "r1",
  model: "claude-haiku-5-5" as const,
  apiKey: new Secret("sk-test-runner"),
  limits: { maxTurns: 12, maxCostUsd: 0.75, timeoutMs: 1000 },
  now: Date.now,
};

describe("collectRun", () => {
  it("records usage, cost, sdkCost and timings from the events", async () => {
    let clock = 100;
    const s = scripted(() => [
      { type: "usage", t: 1, turn: 1, request: usage, total: usage, costUsd: 0.002 },
      okResult,
      finished({ costUsd: 0.003, sdkCostUsd: 0.0031, usage: { ...usage, cacheReadTokens: 7 } }),
    ]);
    const run = await collectRun({ ...collectBase, engine: s.engine, now: () => (clock += 5) });
    expect(run).toMatchObject({
      status: "succeeded",
      costUsd: 0.003,
      sdkCostUsd: 0.0031,
      usage: { cacheReadTokens: 7 },
      firstEventMs: 5,
      errorCode: null,
    });
    expect(run.result?.riskScore).toBe(5);
    expect(run.latencyMs).toBeGreaterThan(run.firstEventMs ?? 0);
  });

  it("drops a result that does not parse as ReviewResult", async () => {
    const bad = { ...okResult, result: { summary: "", riskScore: 500, comments: [] } } as RunEvent;
    const run = await collectRun({
      ...collectBase,
      engine: scripted(() => [bad, finished()]).engine,
    });
    expect(run).toMatchObject({ status: "succeeded", result: null });
  });

  it("passes the repaired flag through", async () => {
    const repairedResult = { ...okResult, repaired: true } as RunEvent;
    const yes = await collectRun({
      ...collectBase,
      engine: scripted(() => [repairedResult, finished()]).engine,
    });
    expect(yes).toMatchObject({ status: "succeeded", repaired: true });
    const no = await collectRun({
      ...collectBase,
      engine: scripted(() => [okResult, finished()]).engine,
    });
    expect(no.repaired).toBe(false);
  });

  it("drops the result of a run that did not succeed", async () => {
    const s = scripted(() => [okResult, finished({ status: "capped", errorCode: "max_budget" })]);
    const run = await collectRun({ ...collectBase, engine: s.engine });
    expect(run).toMatchObject({ status: "capped", result: null, errorCode: "max_budget" });
  });

  it("turns a throwing engine or a missing run.finished into a failed run", async () => {
    const throwing: ReviewEngine = {
      kind: "agent-sdk",
      // eslint-disable-next-line require-yield
      async *run() {
        throw new Error("boom");
      },
    };
    const thrown = await collectRun({ ...collectBase, engine: throwing });
    expect(thrown).toMatchObject({ status: "failed", result: null, errorCode: "internal" });
    // Nothing reported: the cost is unknown, so the runner fails closed on it.
    expect(thrown.costUsd).toBeNaN();

    const truncated = scripted(() => [
      { type: "usage", t: 1, turn: 1, request: usage, total: usage, costUsd: 0.004 },
      okResult,
    ]).engine;
    expect(await collectRun({ ...collectBase, engine: truncated })).toMatchObject({
      status: "failed",
      result: null,
      errorCode: "internal",
      costUsd: 0.004,
    });
  });

  it("does not trust typed event fields: bad usage, cost, sdk cost and error code", async () => {
    const s = scripted(() => [
      finished({
        status: "failed",
        usage: { ...usage, inputTokens: -1 },
        costUsd: Number.POSITIVE_INFINITY,
        sdkCostUsd: -2,
        errorCode: "upstream said <b>no</b>" as never,
      }),
    ]);
    const run = await collectRun({ ...collectBase, engine: s.engine });
    expect(run.usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(run.costUsd).toBeNaN();
    expect(run).toMatchObject({ sdkCostUsd: null, errorCode: "internal" });
  });

  it("passes an outside abort through to the engine", async () => {
    const outer = new AbortController();
    const engine: ReviewEngine = {
      kind: "agent-sdk",
      async *run(input) {
        await new Promise<void>((r) => input.signal.addEventListener("abort", () => r()));
        yield finished({ status: "cancelled", errorCode: "aborted" });
      },
    };
    const pending = collectRun({ ...collectBase, engine, signal: outer.signal });
    outer.abort();
    expect(await pending).toMatchObject({ status: "cancelled", errorCode: "aborted" });
  });
});

/** Engine that spends `spend(cap)` of the per-run cap it is given, after `delayMs`. */
function spender(spend: (cap: number) => number, delayMs = 2) {
  let calls = 0;
  let inFlight = 0;
  let peak = 0;
  const caps: number[] = [];
  const engine: ReviewEngine = {
    kind: "agent-sdk",
    async *run(input) {
      calls++;
      inFlight++;
      peak = Math.max(peak, inFlight);
      caps.push(input.limits.maxCostUsd);
      await new Promise((r) => setTimeout(r, delayMs));
      inFlight--;
      yield okResult;
      yield finished({ costUsd: spend(input.limits.maxCostUsd) });
    },
  };
  return { engine, caps, calls: () => calls, peak: () => peak };
}

const manyCases = (n: number) => Array.from({ length: n }, (_, i) => fakeCase(`c${i}`));

describe("runEval scheduling", () => {
  it("retries retriable failures with exponential backoff, then scores the last attempt", async () => {
    const sleep = vi.fn(async () => undefined);
    const s = scripted((n) =>
      n < 2
        ? [finished({ status: "failed", errorCode: "model_error", costUsd: 0.01 })]
        : [okResult, finished({ costUsd: 0.02 })],
    );
    const outcome = await runEval(
      options({ engineFor: () => s.engine, sleep, backoffMs: 100, retries: 2 }),
    );
    expect(s.calls()).toBe(3);
    expect(sleep.mock.calls).toEqual([[100], [200]]);
    expect(outcome.attempts).toBe(3);
    expect(outcome.totalCostUsd).toBeCloseTo(0.04, 10);
    expect(outcome.summary?.results[0]).toMatchObject({ status: "succeeded", costUsd: 0.02 });
  });

  it("records the failure once retries are exhausted and never retries other errors", async () => {
    const always = scripted(() => [
      finished({ status: "failed", errorCode: "github_unavailable" }),
    ]);
    const o1 = await runEval(options({ engineFor: () => always.engine, retries: 1 }));
    expect(always.calls()).toBe(2);
    expect(o1.summary?.results[0]).toMatchObject({ errorCode: "github_unavailable" });

    const invalid = scripted(() => [
      finished({ status: "invalid_output", errorCode: "invalid_output" }),
    ]);
    await runEval(options({ engineFor: () => invalid.engine, retries: 3 }));
    expect(invalid.calls()).toBe(1);
  });

  it("checks the budget again before a retry", async () => {
    const s = scripted((_, input) => [
      finished({ status: "failed", errorCode: "model_error", costUsd: input.limits.maxCostUsd }),
    ]);
    const outcome = await runEval(
      options({ engineFor: () => s.engine, maxUsd: 0.5, retries: 3, concurrency: 1 }),
    );
    expect(s.calls()).toBe(1);
    expect(outcome).toMatchObject({ stopped: true, stopReason: "budget", summary: null });
    expect(outcome.totalCostUsd).toBe(0.5);
  });

  it("stops at EVAL_MAX_USD and summarizes only cases whose trials all ran", async () => {
    // Per-run cap 0.75. $0.30 + $0.30 leaves $0.60, less than a full cap: stop, never a cramped run.
    const s = spender(() => 0.3, 0);
    const outcome = await runEval(
      options({ cases: manyCases(3), engineFor: () => s.engine, maxUsd: 1.2, concurrency: 1 }),
    );
    expect(s.calls()).toBe(2);
    expect(s.caps).toEqual([0.75, 0.75]);
    expect(outcome).toMatchObject({ stopped: true, stopReason: "budget", skippedCaseIds: ["c2"] });
    expect(outcome.totalCostUsd).toBeCloseTo(0.6, 10);
    expect(EvalRunSummary.parse(outcome.summary).results.map((r) => r.caseId)).toEqual([
      "c0",
      "c1",
    ]);
  });

  it("never aborts an in-flight run when it stops on budget", async () => {
    // Per-run cap 0.5 at concurrency 2. The fast run spends 0.5 while the slow one holds its
    // 0.5 reservation, so nothing more fits; the stop waits for the slow run, which completes.
    const seen: boolean[] = [];
    let call = 0;
    const engine: ReviewEngine = {
      kind: "agent-sdk",
      async *run(input) {
        const slow = call++ === 1;
        await new Promise((r) => setTimeout(r, slow ? 30 : 1));
        seen.push(input.signal.aborted);
        yield okResult;
        yield finished({ costUsd: input.limits.maxCostUsd });
      },
    };
    const outcome = await runEval(
      options({ cases: manyCases(4), engineFor: () => engine, maxUsd: 1, concurrency: 2 }),
    );
    expect(call).toBe(2);
    expect(seen).toEqual([false, false]);
    expect(outcome).toMatchObject({ stopReason: "budget", skippedCaseIds: ["c2", "c3"] });
    expect(outcome.summary?.results.map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
  });

  it("drops a case whose second trial was cut off by the cap", async () => {
    const s = spender((cap) => cap, 0);
    const outcome = await runEval(
      options({ trials: 2, engineFor: () => s.engine, maxUsd: 0.5, concurrency: 1 }),
    );
    expect(outcome).toMatchObject({ stopped: true, summary: null, skippedCaseIds: ["c1"] });
  });

  it("splits the budget into per-run caps of min(limit, maxUsd / concurrency)", async () => {
    const one = spender(() => 0, 0);
    await runEval(options({ engineFor: () => one.engine, maxUsd: 0.2 }));
    expect(one.caps).toEqual([0.2]);

    const four = spender(() => 0, 0);
    await runEval(options({ cases: manyCases(4), engineFor: () => four.engine, maxUsd: 1 }));
    expect(four.caps).toEqual([0.25, 0.25, 0.25, 0.25]);

    const big = spender(() => 0, 0);
    await runEval(
      options({ cases: manyCases(2), engineFor: () => big.engine, maxUsd: 12, concurrency: 2 }),
    );
    expect(big.caps).toEqual([0.75, 0.75]);
  });

  describe.each([4, 8])("hard spend bound at concurrency %i", (concurrency) => {
    it.each([
      ["spends its whole cap", (cap: number) => cap, true],
      ["spends a third of its cap", (cap: number) => cap / 3, true],
      ["overruns small caps with a fixed $0.07", () => 0.07, false],
    ])("keeps total spend within the bound when every run %s", async (_name, spend, honours) => {
      const s = spender(spend);
      const outcome = await runEval(
        options({ cases: manyCases(40), engineFor: () => s.engine, maxUsd: 0.5, concurrency }),
      );
      expect(outcome.stopReason).toBe("budget");
      expect(s.peak()).toBeGreaterThan(1);
      expect(s.peak()).toBeLessThanOrEqual(concurrency);
      if (honours) {
        // Exact up to float rounding (documented in ADR-029).
        expect(outcome.totalCostUsd).toBeLessThanOrEqual(0.5 + 1e-9);
      } else {
        // An engine that ignores its cap can only add its own overrun per in-flight run.
        expect(outcome.totalCostUsd).toBeLessThanOrEqual(0.5 + concurrency * 0.07);
      }
      for (const cap of s.caps) expect(cap).toBeLessThanOrEqual(0.5 / concurrency + 1e-12);
    });
  });

  // Per-run caps that are not exact in binary used to leave float residue in the reserved total,
  // so the runner waited forever for an attempt that was not in flight.
  describe.each([
    [0.2, 4],
    [1, 3],
    [0.7, 7],
    [0.4, 4],
    [0.8, 4],
    [0.3, 4],
  ])("budget stop at maxUsd %f, concurrency %i", (maxUsd, concurrency) => {
    it.each([
      ["its whole cap", 1],
      ["0.37 of its cap", 0.37],
    ])(
      "ends with a budget stop when every run spends %s",
      async (_name, share) => {
        const s = spender((cap) => cap * share, 0);
        const outcome = await runEval(
          options({ cases: manyCases(60), engineFor: () => s.engine, maxUsd, concurrency }),
        );
        expect(outcome.stopReason).toBe("budget");
        expect(outcome.totalCostUsd).toBeLessThanOrEqual(maxUsd + 1e-9);
      },
      5_000,
    );
  });

  it.each([
    ["NaN", Number.NaN],
    ["undefined", undefined],
    ["negative", -0.2],
    ["infinite", Number.POSITIVE_INFINITY],
  ])("fails closed on a %s cost: charges the reservation and stops", async (_name, cost) => {
    for (const errorCode of [undefined, "model_error"] as const) {
      const s = scripted(() => [
        finished({
          status: errorCode ? "failed" : "succeeded",
          errorCode,
          costUsd: cost as number,
        }),
      ]);
      const outcome = await runEval(
        options({ cases: manyCases(3), engineFor: () => s.engine, maxUsd: 0.5, concurrency: 1 }),
      );
      expect(s.calls()).toBe(1);
      expect(outcome).toMatchObject({
        stopped: true,
        stopReason: "cost_unknown",
        skippedCaseIds: ["c1", "c2"],
      });
      expect(outcome.totalCostUsd).toBe(0.5);
      expect(outcome.summary?.results[0]).toMatchObject({
        status: "failed",
        validOutput: false,
        costUsd: 0.5,
        errorCode: "internal",
      });
    }
  });

  it("aborts in-flight runs and starts no new ones when a case's harness step throws", async () => {
    let calls = 0;
    let abortedSeen = 0;
    const engine: ReviewEngine = {
      kind: "agent-sdk",
      async *run(input) {
        calls++;
        await new Promise<void>((r) => {
          const timer = setTimeout(r, 1000);
          input.signal.addEventListener("abort", () => {
            clearTimeout(timer);
            abortedSeen++;
            r();
          });
        });
        yield input.signal.aborted
          ? finished({ status: "cancelled", errorCode: "aborted" })
          : finished();
      },
    };
    const targetFor = async (c: EvalCase) => {
      if (c.id === "c1") {
        await new Promise((r) => setTimeout(r, 10));
        throw new Error("fixture too large");
      }
      return fakeTarget();
    };
    const outcome = await runEval(
      options({ cases: manyCases(6), engineFor: () => engine, targetFor, concurrency: 2 }),
    );
    expect(calls).toBe(1);
    expect(abortedSeen).toBe(1);
    expect(outcome).toMatchObject({
      stopped: true,
      stopReason: "harness_error",
      failedCaseId: "c1",
      skippedCaseIds: ["c1", "c2", "c3", "c4", "c5"],
    });
    expect(outcome.summary?.results[0]).toMatchObject({ caseId: "c0", status: "cancelled" });
  });

  it("refuses a live engine without a key and a non-positive budget", async () => {
    await expect(runEval(options({ apiKey: undefined }))).rejects.toThrow(/needs an API key/);
    for (const maxUsd of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(runEval(options({ maxUsd }))).rejects.toThrow(RangeError);
    }
    const replay = await runEval(options({ engineKind: "replay", apiKey: undefined }));
    expect(replay.stopped).toBe(false);
  });

  it("hands live engines the configured key as a Secret", async () => {
    const s = scripted(() => [okResult, finished()]);
    await runEval(options({ engineFor: () => s.engine, apiKey: new Secret("sk-test-live-key") }));
    expect(s.inputs[0]?.apiKey).toBeInstanceOf(Secret);
    expect(s.inputs[0]?.apiKey.reveal()).toBe("sk-test-live-key");
  });

  it("does not meter replay: recorded cost never counts toward the cap", async () => {
    const s = spender(() => 0.4, 0);
    const outcome = await runEval(
      options({
        engineKind: "replay",
        cases: manyCases(5),
        engineFor: () => s.engine,
        maxUsd: 0.5,
      }),
    );
    expect(outcome).toMatchObject({ stopped: false, totalCostUsd: 0 });
    expect(outcome.reportedCostUsd).toBeCloseTo(2, 10);
  });

  it("runs at most `concurrency` engines at once and keeps case-then-trial order", async () => {
    const s = spender(() => 0, 5);
    const cases = manyCases(5);
    const outcome = await runEval(
      options({ cases, trials: 2, engineFor: () => s.engine, concurrency: 3 }),
    );
    expect(s.peak()).toBe(3);
    const summary = EvalRunSummary.parse(outcome.summary);
    expect(summary.results.map((r) => `${r.caseId}#${r.trial}`)).toEqual(
      cases.flatMap((c) => [`${c.id}#1`, `${c.id}#2`]),
    );
    expect(summary.metrics.cleanPasses).toEqual({ count: 10, total: 10 });
  });

  it("builds the fixture target once per case", async () => {
    const targetFor = vi.fn(fakeTarget);
    await runEval(options({ trials: 3, targetFor }));
    expect(targetFor).toHaveBeenCalledTimes(1);
  });

  it("marks only replay summaries as synthetic", async () => {
    const live = await runEval(options({ engineKind: "agent-sdk" }));
    expect(live.summary?.synthetic).toBe(false);
    const replay = await runEval(options({ engineKind: "replay" }));
    expect(replay.summary?.synthetic).toBe(true);
  });
});
