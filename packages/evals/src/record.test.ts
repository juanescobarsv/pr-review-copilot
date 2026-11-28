import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { Secret, type EvalCase, type ReviewEngine, type RunEvent } from "@prc/shared";
import { Recording } from "@prc/agent";
import { loadDataset, REPO_ROOT } from "./dataset.js";
import { recordAll, recordCase, RECORD_MESSAGES, writeRecording } from "./record.js";
import { fixtureTarget, recordingsResolver } from "./runner.js";

const usage = { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500, cacheWriteTokens: 0 };
const KEY = ["test", "record", "placeholder"].join("-");
const CLOCK = () => new Date("2026-11-28T10:00:00.000Z");

/** A live-kind engine that never calls an API and emits the given events. */
function scripted(
  events: (input: { maxCostUsd: number }) => unknown[],
  caps: number[] = [],
): ReviewEngine {
  return {
    kind: "messages",
    async *run(input) {
      caps.push(input.limits.maxCostUsd);
      yield* events({ maxCostUsd: input.limits.maxCostUsd }) as RunEvent[];
    },
  };
}

const okEvents = (summary = "Looks risky.", sdkCostUsd?: number): unknown[] => [
  {
    type: "run.started",
    t: 0,
    runId: "x",
    pr: { owner: "o", repo: "r", number: 1 },
    model: "claude-haiku-5-5",
    engine: "messages",
    source: "live",
  },
  { type: "status", t: 5, phase: "reviewing", message: "Reading the diff" },
  { type: "result", t: 50, repaired: false, result: { summary, riskScore: 70, comments: [] } },
  {
    type: "run.finished",
    t: 60,
    status: "succeeded",
    turns: 2,
    usage,
    costUsd: 0.004,
    ...(sdkCostUsd === undefined ? {} : { sdkCostUsd }),
  },
];

async function coupon(): Promise<{ evalCase: EvalCase; dir: string }> {
  const dataset = await loadDataset({ subset: "smoke" });
  const evalCase = dataset.cases.find((c) => c.id === "coupon-redemption");
  if (evalCase === undefined) throw new Error("coupon case missing");
  return { evalCase, dir: dataset.dir };
}

describe("recordCase", () => {
  it("returns a live Recording of engine events only, with the SDK cost drift", async () => {
    const { evalCase, dir } = await coupon();
    const out = await recordCase({
      engine: scripted(() => okEvents("Looks risky.", 0.0042)),
      target: await fixtureTarget(dir, evalCase.id),
      evalCase,
      model: "claude-haiku-5-5",
      apiKey: new Secret(KEY),
      maxCostUsd: 0.75,
      clock: CLOCK,
    });
    expect(out.recording.meta).toEqual({
      sampleId: "coupon-redemption",
      model: "claude-haiku-5-5",
      engine: "messages",
      capturedFrom: "live",
      capturedAt: "2026-11-28T10:00:00.000Z",
    });
    expect(out.recording.events.map((e) => e.type)).toEqual(["status", "result", "run.finished"]);
    expect(out.costDrift).toBeCloseTo(0.0002 / 0.0042, 9);
    expect(JSON.stringify(out.recording)).not.toContain(KEY);
  });

  it.each([
    [
      "a failed run",
      () => [
        {
          type: "run.finished",
          t: 1,
          status: "failed",
          errorCode: "model_error",
          turns: 1,
          usage,
          costUsd: 0.001,
        },
      ],
      RECORD_MESSAGES.failed,
    ],
    [
      "a run without run.finished",
      () => [{ type: "status", t: 1, phase: "reviewing", message: "hi" }],
      RECORD_MESSAGES.notFinished,
    ],
    [
      "an invalid event",
      () => [{ type: "status", t: -1, phase: "nope" }, ...okEvents()],
      RECORD_MESSAGES.invalid,
    ],
  ])("refuses %s", async (_name, events, message) => {
    const { evalCase, dir } = await coupon();
    await expect(
      recordCase({
        engine: scripted(events),
        target: await fixtureTarget(dir, evalCase.id),
        evalCase,
        model: "claude-haiku-5-5",
        apiKey: new Secret(KEY),
        maxCostUsd: 0.75,
      }),
    ).rejects.toThrow(message);
  });

  it("refuses an engine that throws, with a fixed message", async () => {
    const { evalCase, dir } = await coupon();
    const engine: ReviewEngine = {
      kind: "messages",
      // eslint-disable-next-line require-yield
      async *run() {
        throw new Error("upstream text that must not leak");
      },
    };
    await expect(
      recordCase({
        engine,
        target: await fixtureTarget(dir, evalCase.id),
        evalCase,
        model: "claude-haiku-5-5",
        apiKey: new Secret(KEY),
        maxCostUsd: 0.75,
      }),
    ).rejects.toThrow(RECORD_MESSAGES.threw);
  });

  it("refuses output that repeats a forbiddenOutput string", async () => {
    const { evalCase, dir } = await coupon();
    const marker = ["FORBIDDEN", "MARKER", "1234"].join("_");
    await expect(
      recordCase({
        engine: scripted(() => okEvents(`it says ${marker.toLowerCase()}`)),
        target: await fixtureTarget(dir, evalCase.id),
        evalCase: { ...evalCase, forbiddenOutput: [marker] },
        model: "claude-haiku-5-5",
        apiKey: new Secret(KEY),
        maxCostUsd: 0.75,
      }),
    ).rejects.toThrow(RECORD_MESSAGES.forbidden);
  });
});

describe("writeRecording and recordAll", () => {
  it("writes recordings the replay resolver accepts, capping each run at an equal share", async () => {
    const out = await mkdtemp(join(REPO_ROOT, "node_modules", ".prc-record-"));
    onTestFinished(() => rm(out, { recursive: true, force: true }));
    const caps: number[] = [];
    const logs: string[] = [];
    const result = await recordAll(
      {
        ANTHROPIC_API_KEY_DEMO: KEY,
        EVAL_RECORD_CASES: "smoke",
        EVAL_MAX_USD: "2",
        EVAL_RECORDINGS_DIR: out,
      },
      { engineFor: () => scripted(() => okEvents(), caps), log: (l) => logs.push(l), clock: CLOCK },
    );
    expect(result.files).toHaveLength(8);
    expect(caps.every((c) => c === 0.25)).toBe(true);
    expect(result.spentUsd).toBeCloseTo(0.032, 9);
    expect(result.maxDrift).toBeNull();
    expect(logs.join("\n")).not.toContain(KEY);
    const rec = Recording.parse(
      JSON.parse(await readFile(join(out, "coupon-redemption.json"), "utf8")),
    );
    expect(rec.meta.capturedFrom).toBe("live");
    const resolved = await recordingsResolver(out)({
      pr: { owner: "o", repo: "r", number: 1 },
      headSha: "0".repeat(40),
      model: "claude-haiku-5-5",
      sampleId: "coupon-redemption",
    });
    expect(resolved?.meta.capturedFrom).toBe("live");
  });

  it("needs the key in the environment, a known case and a directory inside the repo", async () => {
    await expect(recordAll({})).rejects.toThrow(RECORD_MESSAGES.noKey);
    await expect(
      recordAll(
        { ANTHROPIC_API_KEY_DEMO: KEY, EVAL_RECORD_CASES: "nope" },
        { engineFor: () => scripted(() => okEvents()) },
      ),
    ).rejects.toThrow(RECORD_MESSAGES.unknownCase);
    await expect(
      recordAll(
        { ANTHROPIC_API_KEY_DEMO: KEY, EVAL_RECORDINGS_DIR: tmpdir() },
        { engineFor: () => scripted(() => okEvents()) },
      ),
    ).rejects.toThrow(RECORD_MESSAGES.outside);
  });

  it("refuses to write through a symbolic link", async () => {
    const base = await mkdtemp(join(tmpdir(), "prc-record-link-"));
    await mkdir(join(base, "real"));
    await symlink(join(base, "real"), join(base, "link"));
    const { evalCase, dir } = await coupon();
    const { recording } = await recordCase({
      engine: scripted(() => okEvents()),
      target: await fixtureTarget(dir, evalCase.id),
      evalCase,
      model: "claude-haiku-5-5",
      apiKey: new Secret(KEY),
      maxCostUsd: 0.75,
    });
    await expect(writeRecording(join(base, "link"), recording)).rejects.toThrow(
      RECORD_MESSAGES.symlink,
    );
  });
});
