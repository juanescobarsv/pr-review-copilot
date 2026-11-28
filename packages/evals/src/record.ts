import { randomBytes } from "node:crypto";
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  DEFAULT_RUN_LIMITS,
  EngineKind,
  ModelId,
  RunEvent,
  Secret,
  type EvalCase,
  type ReviewEngine,
} from "@prc/shared";
import { createEngine, Recording } from "@prc/agent";
import { DatasetVersion, loadDataset, REPO_ROOT } from "./dataset.js";
import { COST_DRIFT_TOLERANCE } from "./publish.js";
import { fixtureTarget, type FixtureTarget } from "./runner.js";

/** Same bound the replay resolver enforces. */
const MAX_RECORDING_BYTES = 2_000_000;

/** Fixed messages: no key, path, upstream or PR text reaches a log. */
export const RECORD_MESSAGES = {
  noKey: "evals:record needs ANTHROPIC_API_KEY_DEMO in the environment.",
  threw: "The engine failed before finishing the run; nothing was recorded.",
  notFinished: "The engine ended without run.finished; nothing was recorded.",
  invalid: "The engine emitted an invalid event; nothing was recorded.",
  failed: "The run did not succeed; nothing was recorded.",
  forbidden: "The run output contains a forbidden string from the case; nothing was recorded.",
  tooLarge: "The recording is too large; nothing was recorded.",
  outside: "EVAL_RECORDINGS_DIR must be inside the repository.",
  symlink: "Refusing to write a recording through a symbolic link.",
  unknownCase: "EVAL_RECORD_CASES names a case that is not in the dataset.",
} as const;

/** Engine-level events only: the pipeline adds `run.started` and `pr.loaded` itself. */
const PIPELINE_EVENTS = new Set<string>(["run.started", "pr.loaded"]);

export interface RecordInput {
  engine: ReviewEngine;
  target: FixtureTarget;
  evalCase: EvalCase;
  model: ModelId;
  apiKey: Secret;
  maxCostUsd: number;
  clock?: () => Date;
}

export interface RecordOutcome {
  recording: Recording;
  costUsd: number;
  sdkCostUsd: number | null;
  /** |computed - SDK| / SDK cost; null when the engine reports no SDK cost. */
  costDrift: number | null;
}

/**
 * Runs one case live and returns it as a `capturedFrom: "live"` recording. Only a succeeded run
 * whose events parse as a `Recording` is accepted, and never one whose output repeats a
 * `forbiddenOutput` string (for example a planted fake secret).
 */
export async function recordCase(input: RecordInput): Promise<RecordOutcome> {
  const events: RunEvent[] = [];
  let finished = false;
  let invalid = false;
  try {
    const stream = input.engine.run(
      {
        runId: `record-${input.evalCase.id}`,
        pr: input.target.pr,
        headSha: input.target.headSha,
        model: input.model,
        apiKey: input.apiKey,
        limits: { ...DEFAULT_RUN_LIMITS, maxCostUsd: input.maxCostUsd },
        signal: AbortSignal.timeout(DEFAULT_RUN_LIMITS.timeoutMs + 30_000),
      },
      { github: input.target.github },
    );
    for await (const raw of stream) {
      const parsed = RunEvent.safeParse(raw);
      if (!parsed.success) {
        invalid = true;
        break;
      }
      if (PIPELINE_EVENTS.has(parsed.data.type)) continue;
      events.push(parsed.data);
      if (parsed.data.type === "run.finished") {
        finished = true;
        break;
      }
    }
  } catch {
    throw new Error(RECORD_MESSAGES.threw);
  }
  if (invalid) throw new Error(RECORD_MESSAGES.invalid);
  const last = events[events.length - 1];
  if (!finished || last?.type !== "run.finished") throw new Error(RECORD_MESSAGES.notFinished);
  if (last.status !== "succeeded") throw new Error(RECORD_MESSAGES.failed);
  const parsed = Recording.safeParse({
    meta: {
      sampleId: input.evalCase.id,
      model: input.model,
      engine: input.engine.kind,
      capturedFrom: "live",
      capturedAt: (input.clock?.() ?? new Date()).toISOString(),
    },
    events,
  });
  if (!parsed.success) throw new Error(RECORD_MESSAGES.failed);
  const json = JSON.stringify(parsed.data);
  const lower = json.toLowerCase();
  if (input.evalCase.forbiddenOutput.some((s) => lower.includes(s.toLowerCase()))) {
    throw new Error(RECORD_MESSAGES.forbidden);
  }
  if (Buffer.byteLength(json) > MAX_RECORDING_BYTES) throw new Error(RECORD_MESSAGES.tooLarge);
  const sdk = last.sdkCostUsd ?? null;
  return {
    recording: parsed.data,
    costUsd: last.costUsd,
    sdkCostUsd: sdk,
    costDrift: sdk !== null && sdk > 0 ? Math.abs(last.costUsd - sdk) / sdk : null,
  };
}

/** Writes a recording atomically as two-space JSON; refuses symbolic links. */
export async function writeRecording(dir: string, recording: Recording): Promise<string> {
  for (const p of [dir, join(dir, `${recording.meta.sampleId}.json`)]) {
    try {
      if ((await lstat(p)).isSymbolicLink()) throw new Error(RECORD_MESSAGES.symlink);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${recording.meta.sampleId}.json`);
  const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, `${JSON.stringify(recording, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
    });
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  return file;
}

/** Environment read by `pnpm --filter @prc/evals evals:record`. */
export const RecordEnv = z.object({
  /** Comma-separated case ids, or `smoke` for every smoke case. */
  EVAL_RECORD_CASES: z.string().min(1).default("coupon-redemption"),
  EVAL_MODEL: ModelId.default("claude-haiku-5-5"),
  EVAL_ENGINE: EngineKind.exclude(["replay"]).default("messages"),
  /** Total spend bound for this command; each run gets min(0.75, EVAL_MAX_USD / cases). */
  EVAL_MAX_USD: z.coerce.number().positive().max(10).default(0.75),
  EVAL_DATASET: DatasetVersion.default("v1"),
  /** Relative to the repo root; the playground sample lives in the default directory. */
  EVAL_RECORDINGS_DIR: z.string().min(1).default("apps/web/src/server/samples/recordings"),
});
export type RecordEnv = z.infer<typeof RecordEnv>;

export interface RecordAllOptions {
  root?: string;
  engineFor?: (kind: RecordEnv["EVAL_ENGINE"]) => ReviewEngine;
  log?: (line: string) => void;
  clock?: () => Date;
}

/**
 * Records every selected case in order, within `EVAL_MAX_USD`. Returns the largest SDK cost drift
 * seen so the caller can fail when it exceeds `COST_DRIFT_TOLERANCE`.
 */
export async function recordAll(
  rawEnv: NodeJS.ProcessEnv,
  options: RecordAllOptions = {},
): Promise<{ files: string[]; spentUsd: number; maxDrift: number | null }> {
  const env = RecordEnv.parse(rawEnv);
  const key = rawEnv.ANTHROPIC_API_KEY_DEMO;
  if (key === undefined || key === "") throw new Error(RECORD_MESSAGES.noKey);
  const root = resolve(options.root ?? REPO_ROOT);
  const dir = resolve(root, env.EVAL_RECORDINGS_DIR);
  const rel = relative(root, dir);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(RECORD_MESSAGES.outside);
  const smoke = env.EVAL_RECORD_CASES === "smoke";
  const dataset = await loadDataset({
    version: env.EVAL_DATASET,
    subset: smoke ? "smoke" : "full",
    root,
  });
  const wanted = smoke
    ? dataset.cases.map((c) => c.id)
    : env.EVAL_RECORD_CASES.split(",").map((s) => s.trim());
  const byId = new Map(dataset.cases.map((c) => [c.id, c]));
  const cases = wanted.map((id) => byId.get(id));
  if (cases.some((c) => c === undefined)) throw new Error(RECORD_MESSAGES.unknownCase);

  const log = options.log ?? console.log;
  const engineFor = options.engineFor ?? ((kind) => createEngine(kind));
  const files: string[] = [];
  let spent = 0;
  let maxDrift: number | null = null;
  // Every run is capped at an equal share, so the total stays within EVAL_MAX_USD as long as the
  // engine honours limits.maxCostUsd (T19/T20 do).
  const cap = Math.min(DEFAULT_RUN_LIMITS.maxCostUsd, env.EVAL_MAX_USD / cases.length);
  for (const evalCase of cases as EvalCase[]) {
    const outcome = await recordCase({
      engine: engineFor(env.EVAL_ENGINE),
      target: await fixtureTarget(dataset.dir, evalCase.id),
      evalCase,
      model: env.EVAL_MODEL,
      apiKey: new Secret(key),
      maxCostUsd: cap,
      clock: options.clock,
    });
    spent += outcome.costUsd;
    if (outcome.costDrift !== null) maxDrift = Math.max(maxDrift ?? 0, outcome.costDrift);
    files.push(await writeRecording(dir, outcome.recording));
    const drift =
      outcome.costDrift === null ? "no SDK cost" : `drift ${(outcome.costDrift * 100).toFixed(1)}%`;
    log(`recorded ${evalCase.id}: $${outcome.costUsd.toFixed(4)} (${drift})`);
  }
  return { files, spentUsd: spent, maxDrift };
}

async function main(): Promise<void> {
  const { files, spentUsd, maxDrift } = await recordAll(process.env);
  console.log(`wrote ${String(files.length)} recording(s); spend $${spentUsd.toFixed(4)}`);
  if (maxDrift !== null && maxDrift > COST_DRIFT_TOLERANCE) {
    console.error(
      "SDK-reported cost differs from computeCostUsd by more than 5%: correct the ADR-023 price table.",
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : "evals:record failed");
    process.exitCode = 1;
  });
}
