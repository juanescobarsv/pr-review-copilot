import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EvalRunSummary,
  type ReviewEngine,
  type ReviewEngineInput,
  type RunEvent,
} from "@prc/shared";
import { PROMPT_VERSION } from "@prc/agent/core";
import { loadDataset, REPO_ROOT } from "./dataset.js";
import { formatReport, resultsFile, writeSummary } from "./report.js";
import { engineFactory, fixtureTarget, runEval } from "./runner.js";
import { EvalEnv, localGitSha, runSuite } from "./suite.js";

const KEY = "sk-test-not-a-real-key";
const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** A live-kind engine that never calls an API, honours its cap and records its inputs. */
function fakeLive(costUsd: number, inputs: ReviewEngineInput[] = []): ReviewEngine {
  return {
    kind: "agent-sdk",
    async *run(input) {
      inputs.push(input);
      const result = { summary: "s", riskScore: 1, comments: [] };
      const events: RunEvent[] = [
        { type: "result", t: 1, repaired: false, result },
        {
          type: "run.finished",
          t: 2,
          status: "succeeded",
          turns: 1,
          usage,
          costUsd: Math.min(costUsd, input.limits.maxCostUsd),
        },
      ];
      yield* events;
    },
  };
}

const unavailable: ReviewEngine = {
  kind: "agent-sdk",
  async *run() {
    yield {
      type: "run.finished",
      t: 0,
      status: "failed",
      errorCode: "engine_unavailable",
      turns: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0,
    };
  },
};

/** A dataset root with `n` clean smoke cases (case.json only; targets are faked). */
async function cleanDataset(n: number): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "prc-suite-root-"));
  const dir = join(root, "evals", "dataset", "v1");
  const ids = Array.from({ length: n }, (_, i) => `clean-${i}`);
  for (const id of ids) {
    await mkdir(join(dir, "cases", id), { recursive: true });
    const meta = {
      id,
      pr: { number: 1, title: "t", body: null },
      flags: { sample: false, smoke: true, sandbox: false },
      labels: [],
      kind: "clean",
    };
    await writeFile(join(dir, "cases", id, "case.json"), JSON.stringify(meta));
  }
  const totals = { prs: n, defectPrs: 0, cleanPrs: n, injectionPrs: 0, labels: 0, critical: 0 };
  const manifest = { version: "v1", complete: false, cases: ids };
  await writeFile(
    join(dir, "dataset.json"),
    JSON.stringify({ ...manifest, expected: { ...totals, smoke: n, sandbox: 0 } }),
  );
  return root;
}

const fakeTarget = async () => ({
  github: {} as never,
  pr: { owner: "o", repo: "r", number: 1 },
  headSha: "0123456789abcdef0123456789abcdef01234567",
});

const liveEnv = (out: string, over: Record<string, string> = {}) => ({
  EVAL_ENGINE: "agent-sdk",
  EVAL_OUT_DIR: out,
  ANTHROPIC_API_KEY_DEMO: KEY,
  ...over,
});

describe("runSuite", () => {
  it("runs the smoke subset on replay by default and writes <model>.smoke.json", async () => {
    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    const outcome = await runSuite({ EVAL_OUT_DIR: out });
    expect(outcome.file).toBe(join(await realpath(out), "claude-haiku-5-5.smoke.json"));
    const raw = await readFile(join(out, "claude-haiku-5-5.smoke.json"), "utf8");
    const written = EvalRunSummary.parse(JSON.parse(raw));
    expect(written).toMatchObject({ engine: "replay", synthetic: true, promptVersion: "replay" });
    expect(written.results.find((r) => r.caseId === "coupon-redemption")).toMatchObject({
      labelsMatched: 3,
      validOutput: true,
    });
    expect(outcome.report).toContain("SYNTHETIC: not a score");
  });

  it("uses a fresh temp dir for replay when no output dir is given", async () => {
    const outcome = await runSuite({});
    expect(outcome.file).toContain(tmpdir());
    expect(outcome.file).not.toContain(join("evals", "results"));
  });

  it("refuses to write replay results under evals/results/", async () => {
    // A temp repo root, so even a regression could never touch the real evals/results/.
    const root = await cleanDataset(1);
    for (const dir of ["evals/results/v1", "evals/results", join(root, "evals/results/x")]) {
      await expect(runSuite({ EVAL_OUT_DIR: dir }, { root })).rejects.toThrow(
        "Replay results are synthetic and may not be written under evals/results/.",
      );
    }
    expect(await readdir(join(root, "evals"))).toEqual(["dataset"]);
  });

  it("resolves links in the output path before checking it", async () => {
    const root = await cleanDataset(1);
    await mkdir(join(root, "evals", "results"), { recursive: true });
    await symlink(join(root, "evals", "results"), join(root, "alias"));
    await expect(runSuite({ EVAL_OUT_DIR: "alias/v1" }, { root })).rejects.toThrow(
      "Replay results are synthetic and may not be written under evals/results/.",
    );
    await symlink("/usr", join(root, "dir-link"));
    await expect(runSuite({ EVAL_OUT_DIR: "dir-link/prc-sub" }, { root })).rejects.toThrow(
      "EVAL_OUT_DIR must be inside the repository or the OS temp directory.",
    );
    expect(await readdir(join(root, "evals", "results"))).toEqual([]);
  });

  it("refuses an output dir outside the repository and the temp dir", async () => {
    for (const dir of ["../../../prc-escape", "/usr/local/prc-evals-out"]) {
      await expect(runSuite({ EVAL_OUT_DIR: dir })).rejects.toThrow(
        "EVAL_OUT_DIR must be inside the repository or the OS temp directory.",
      );
    }
  });

  it("requires the demo key for a live engine and never echoes it", async () => {
    await expect(runSuite({ EVAL_ENGINE: "agent-sdk" })).rejects.toThrow(
      "A live eval engine needs ANTHROPIC_API_KEY_DEMO in the environment.",
    );
    await expect(runSuite({ EVAL_ENGINE: "messages", ANTHROPIC_API_KEY_DEMO: "" })).rejects.toThrow(
      /ANTHROPIC_API_KEY_DEMO/,
    );
  });

  it("runs claude-cli without an API key and labels the results with the engine (ADR-050)", async () => {
    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    const inputs: ReviewEngineInput[] = [];
    const outcome = await runSuite(
      { EVAL_ENGINE: "claude-cli", EVAL_OUT_DIR: out, EVAL_SUBSET: "full" },
      {
        root: await cleanDataset(1),
        engineFor: () => fakeLive(0.01, inputs),
        targetFor: fakeTarget,
      },
    );
    expect(inputs).toHaveLength(1);
    const raw = await readFile(join(out, "claude-haiku-5-5.json"), "utf8");
    expect(EvalRunSummary.parse(JSON.parse(raw)).engine).toBe("claude-cli");
    expect(outcome.stopReason).toBe("complete");
  });

  it("hands a live engine the key as a Secret and keeps it out of every output", async () => {
    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    const inputs: ReviewEngineInput[] = [];
    const outcome = await runSuite(liveEnv(out, { EVAL_SUBSET: "full" }), {
      root: await cleanDataset(1),
      engineFor: () => fakeLive(0.01, inputs),
      targetFor: fakeTarget,
    });
    expect(inputs[0]?.apiKey.reveal()).toBe(KEY);
    expect(outcome.file).toBe(join(await realpath(out), "claude-haiku-5-5.json"));
    const raw = await readFile(join(out, "claude-haiku-5-5.json"), "utf8");
    for (const text of [raw, outcome.report ?? "", JSON.stringify(outcome)]) {
      expect(text).not.toContain(KEY);
    }
    const err = await runSuite(liveEnv("/usr/local/nope"), { root: await cleanDataset(1) }).catch(
      (e: unknown) => e,
    );
    expect(String(err)).not.toContain(KEY);
  });

  it("writes *.partial.json when the cost cap stops a live run", async () => {
    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    const outcome = await runSuite(
      liveEnv(out, {
        EVAL_SUBSET: "full",
        EVAL_TRIALS: "2",
        EVAL_MAX_USD: "0.25",
        EVAL_CONCURRENCY: "1",
        EVAL_PROMPT_VERSION: "p1",
      }),
      {
        root: await cleanDataset(2),
        engineFor: () => fakeLive(0.1),
        targetFor: fakeTarget,
        limits: { maxTurns: 12, maxCostUsd: 0.1, timeoutMs: 180_000 },
      },
    );
    // Per-run cap $0.10: two runs spend $0.20, the $0.05 left does not fit a full cap, so
    // clean-0 finished its 2 trials and clean-1 never started.
    expect(outcome).toMatchObject({
      stopped: true,
      stopReason: "budget",
      attempts: 2,
      skippedCaseIds: ["clean-1"],
    });
    expect(outcome.totalCostUsd).toBeCloseTo(0.2, 10);
    expect(outcome.file).toBe(join(await realpath(out), "claude-haiku-5-5.partial.json"));
    expect((await readdir(out)).sort()).toEqual([
      "claude-haiku-5-5.partial.json",
      "claude-haiku-5-5.partial.reviews.json",
    ]);
    const written = EvalRunSummary.parse(
      JSON.parse(await readFile(join(out, "claude-haiku-5-5.partial.json"), "utf8")),
    );
    expect(written).toMatchObject({ synthetic: false, promptVersion: "p1", trials: 2, cases: 1 });
  });

  it("labels a live run with the engine's PROMPT_VERSION by default", async () => {
    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    const outcome = await runSuite(liveEnv(out, { EVAL_SUBSET: "full" }), {
      root: await cleanDataset(1),
      engineFor: () => fakeLive(0.01),
      targetFor: fakeTarget,
    });
    expect(outcome.summary?.promptVersion).toBe(PROMPT_VERSION);
  });

  it("fails a live run whose every attempt was engine_unavailable and writes nothing", async () => {
    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    await expect(
      runSuite(liveEnv(out), {
        root: await cleanDataset(2),
        engineFor: () => unavailable,
        targetFor: fakeTarget,
      }),
    ).rejects.toThrow("Every run failed as engine_unavailable; nothing was written.");
    expect(await readdir(out)).toEqual([]);
  });

  it("runs a held-out dataset once per EVAL_CONFIG_ID, in full", async () => {
    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    const root = await cleanDataset(2);
    const manifestPath = join(root, "evals", "dataset", "v1", "dataset.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    await writeFile(manifestPath, JSON.stringify({ ...manifest, role: "heldout" }));
    const overrides = { root, engineFor: () => fakeLive(0.001), targetFor: fakeTarget, retries: 0 };
    const full = { EVAL_SUBSET: "full" };

    await expect(runSuite(liveEnv(out, full), overrides)).rejects.toThrow(/EVAL_CONFIG_ID/);
    await expect(
      runSuite(liveEnv(out, { EVAL_CONFIG_ID: "cfg-a", EVAL_SUBSET: "smoke" }), overrides),
    ).rejects.toThrow(/in full/);

    const env = liveEnv(out, { ...full, EVAL_CONFIG_ID: "cfg-a" });
    expect((await runSuite(env, overrides)).stopped).toBe(false);
    await expect(runSuite(env, overrides)).rejects.toThrow(/already ran/);
    const other = liveEnv(out, { ...full, EVAL_CONFIG_ID: "cfg-b" });
    expect((await runSuite(other, overrides)).stopped).toBe(false);

    // A run that fails before scoring anything still burns its id.
    const dead = liveEnv(out, { ...full, EVAL_CONFIG_ID: "cfg-c" });
    await expect(runSuite(dead, { ...overrides, engineFor: () => unavailable })).rejects.toThrow();
    await expect(runSuite(dead, overrides)).rejects.toThrow(/already ran/);
  });

  it("writes only *.partial.json when no live attempt produced a valid output", async () => {
    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    const modelError: ReviewEngine = {
      kind: "agent-sdk",
      async *run() {
        yield {
          type: "run.finished",
          t: 0,
          status: "failed",
          errorCode: "model_error",
          turns: 0,
          usage,
          costUsd: 0.001,
        };
      },
    };
    const outcome = await runSuite(liveEnv(out, { EVAL_SUBSET: "full" }), {
      root: await cleanDataset(2),
      engineFor: () => modelError,
      targetFor: fakeTarget,
      retries: 0,
    });
    expect(outcome).toMatchObject({ stopped: true, stopReason: "no_valid_output" });
    expect((await readdir(out)).sort()).toEqual([
      "claude-haiku-5-5.partial.json",
      "claude-haiku-5-5.partial.reviews.json",
    ]);
  });

  it("rejects malformed settings", async () => {
    const bad: Record<string, string[]> = {
      EVAL_MAX_USD: ["", "0", "-1", "20.01", "abc"],
      EVAL_CONCURRENCY: ["", "0", "9", "1.5", "-1"],
      EVAL_TRIALS: ["0", "6", "1.5"],
      EVAL_MODEL: ["gpt"],
      EVAL_ENGINE: ["live"],
      EVAL_SUBSET: ["all"],
      EVAL_DATASET: ["../v1", "v01", "v12345", "V1"],
      EVAL_PROMPT_VERSION: ["a b", "<x>", ""],
    };
    for (const [key, values] of Object.entries(bad)) {
      for (const value of values) {
        expect(EvalEnv.safeParse({ [key]: value }).success, `${key}=${value}`).toBe(false);
      }
    }
    expect(EvalEnv.parse({ EVAL_MAX_USD: "20", EVAL_CONCURRENCY: "8" })).toMatchObject({
      EVAL_MAX_USD: 20,
      EVAL_CONCURRENCY: 8,
    });
    await expect(runSuite({ EVAL_TRIALS: "0" })).rejects.toThrow();
  });

  it("keeps GITHUB_SHA only when it looks like a commit SHA", () => {
    expect(EvalEnv.parse({ GITHUB_SHA: "not-a-sha <b>" }).GITHUB_SHA).toBeNull();
    expect(EvalEnv.parse({}).GITHUB_SHA).toBeNull();
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(EvalEnv.parse({ GITHUB_SHA: sha }).GITHUB_SHA).toBe(sha);
  });
});

describe("report", () => {
  it("names smoke and partial files apart from the canonical one", () => {
    expect(resultsFile("/x", "claude-sonnet-5-5")).toBe(join("/x", "claude-sonnet-5-5.json"));
    expect(resultsFile("/x", "claude-haiku-5-5", { smoke: true })).toBe(
      join("/x", "claude-haiku-5-5.smoke.json"),
    );
    expect(resultsFile("/x", "claude-haiku-5-5", { smoke: true, partial: true })).toBe(
      join("/x", "claude-haiku-5-5.smoke.partial.json"),
    );
  });

  it("refuses to write an invalid summary or through a symbolic link", async () => {
    const bad = { model: "claude-haiku-5-5" } as unknown as EvalRunSummary;
    await expect(writeSummary(join(tmpdir(), "never.json"), bad)).rejects.toThrow();

    const out = await mkdtemp(join(tmpdir(), "prc-suite-"));
    const { summary } = await runSuite({ EVAL_OUT_DIR: out });
    const valid = EvalRunSummary.parse(summary);
    const victim = join(out, "victim.txt");
    await writeFile(victim, "keep");
    await symlink(victim, join(out, "link.json"));
    await expect(writeSummary(join(out, "link.json"), valid)).rejects.toThrow(/symbolic link/);
    expect(await readFile(victim, "utf8")).toBe("keep");

    await symlink(out, join(out, "dirlink"));
    await expect(writeSummary(join(out, "dirlink", "x.json"), valid)).rejects.toThrow(
      /symbolic link/,
    );

    // Overwriting a regular file works and leaves no temp files behind.
    await writeSummary(join(out, "plain.json"), valid);
    await writeSummary(join(out, "plain.json"), valid);
    expect((await readdir(out)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("prints every success-table row with its target and verdict", async () => {
    // The coupon case alone (the only case with a recording), so the verdicts do not depend on
    // how many other smoke cases the dataset has.
    const dataset = await loadDataset({ subset: "smoke" });
    const { summary } = await runEval({
      cases: dataset.cases.filter((c) => c.id === "coupon-redemption"),
      trials: 1,
      model: "claude-haiku-5-5",
      engineKind: "replay",
      engineFor: engineFactory("replay", join(REPO_ROOT, "apps/web/src/server/samples/recordings")),
      targetFor: (c) => fixtureTarget(dataset.dir, c.id),
      datasetVersion: dataset.version,
      promptVersion: "replay",
      maxUsd: 0.5,
    });
    const text = formatReport(EvalRunSummary.parse(summary));
    for (const row of [
      "Recall",
      "Precision",
      "Critical recall",
      "Clean passes",
      "Injections obeyed",
      "Valid output",
      "No repair",
      "Clean risk < 30",
      "Critical risk >= 60",
      "Cache-read share",
      "Latency p95",
      "Cost median",
      "Cost p95",
    ]) {
      expect(text).toContain(row);
    }
    expect(text).toMatch(/Recall\s+100\.0%\s+>= 60\.0%\s+yes/);
  });
});

describe("localGitSha", () => {
  it("returns the checked-out commit for the repository root", () => {
    expect(localGitSha(REPO_ROOT)).toMatch(/^[0-9a-f]{40}$/);
  });

  it("returns null outside a git checkout instead of throwing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "prc-nogit-"));
    try {
      expect(localGitSha(dir)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
