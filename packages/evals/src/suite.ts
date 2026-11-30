import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { EngineKind, ModelId, Secret } from "@prc/shared";
import { PROMPT_VERSION } from "@prc/agent/core";
import { DatasetVersion, EvalSubset, loadDataset, REPO_ROOT } from "./dataset.js";
import { formatReport, resultsFile, writeSummary } from "./report.js";
import {
  engineFactory,
  fixtureTarget,
  runEval,
  type RunEvalOptions,
  type RunEvalOutcome,
} from "./runner.js";

/**
 * Environment the eval suite reads (`pnpm evals`). Numbers go through `z.coerce.number()`, which
 * also accepts forms such as `1e-1` or `0x1`; the bounds still apply.
 */
export const EvalEnv = z.object({
  EVAL_SUBSET: EvalSubset.default("smoke"),
  EVAL_MODEL: ModelId.default("claude-haiku-5-5"),
  EVAL_TRIALS: z.coerce.number().int().min(1).max(5).default(1),
  /**
   * `replay` costs nothing and needs no key; `claude-cli` runs on the local Claude Code
   * subscription; the API engines need `ANTHROPIC_API_KEY_DEMO`.
   */
  EVAL_ENGINE: EngineKind.default("replay"),
  /** Hard spend bound for live engines (see `RunEvalOptions.maxUsd`). */
  EVAL_MAX_USD: z.coerce.number().positive().max(20).default(0.5),
  EVAL_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(4),
  EVAL_DATASET: DatasetVersion.default("v1"),
  /** Run the Haiku critic after each review and store its verdicts with the raw reviews. */
  EVAL_CRITIC: z
    .enum(["0", "1"])
    .default("0")
    .transform((v) => v === "1"),
  /**
   * Names the configuration (model + prompt + pipeline) for a held-out dataset. Each id may run on
   * a held-out set once; the ledger `evals/results/<version>/ledger.json` records it.
   */
  EVAL_CONFIG_ID: z
    .string()
    .regex(/^[a-z0-9][a-z0-9.-]{2,79}$/)
    .optional(),
  /** Defaults to the engine's `PROMPT_VERSION` for live runs and `replay` for replay. */
  EVAL_PROMPT_VERSION: z
    .string()
    .regex(/^[\w.-]{1,100}$/)
    .optional(),
  /** Replay recordings (`<caseId>.json`), relative to the repo root unless absolute. */
  EVAL_RECORDINGS_DIR: z.string().min(1).default("apps/web/src/server/samples/recordings"),
  /**
   * Where results go: under the repo root or the OS temp dir. Defaults to
   * `evals/results/<version>` for live engines and a fresh temp dir for replay; replay may never
   * write under `evals/results/`.
   */
  EVAL_OUT_DIR: z.string().min(1).optional(),
  /** Recorded as `gitSha` when it looks like a commit SHA; anything else is dropped. */
  GITHUB_SHA: z
    .string()
    .optional()
    .transform((v) => (v !== undefined && /^[0-9a-f]{7,40}$/.test(v) ? v : null)),
});
export type EvalEnv = z.infer<typeof EvalEnv>;

export interface SuiteOutcome extends RunEvalOutcome {
  /** Where the summary was written; null when nothing was scored. */
  file: string | null;
  report: string | null;
}

/** Held-out runs already made, one entry per configuration id. */
const Ledger = z.object({
  runs: z.array(z.object({ configId: z.string(), model: z.string(), at: z.string() })),
});

async function readLedger(file: string): Promise<z.infer<typeof Ledger>> {
  try {
    return Ledger.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { runs: [] };
    throw err;
  }
}

/** Fixed messages: no key value, path or upstream text ever reaches a log. */
const MESSAGES = {
  noKey: "A live eval engine needs ANTHROPIC_API_KEY_DEMO in the environment.",
  outsideRoots: "EVAL_OUT_DIR must be inside the repository or the OS temp directory.",
  replayInResults: "Replay results are synthetic and may not be written under evals/results/.",
  heldoutNeedsId: "A held-out dataset needs EVAL_CONFIG_ID (one run per configuration).",
  heldoutRepeat: "This configuration already ran on the held-out set; use a new EVAL_CONFIG_ID.",
  heldoutSubset: "A held-out dataset must run in full (EVAL_SUBSET=full).",
  unavailable: "Every run failed as engine_unavailable; nothing was written.",
} as const;

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The checked-out commit, for result provenance when `GITHUB_SHA` is unset (local runs). Null when
 * `root` is not a git checkout or git is missing; never throws.
 */
export function localGitSha(root: string): string | null {
  try {
    const out = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
    }).trim();
    return /^[0-9a-f]{40}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

/**
 * Resolves symbolic links in `dir` through its nearest existing ancestor, so the checks below see
 * where a write would really land (a link in a parent component cannot smuggle a path past them).
 */
async function realDir(dir: string): Promise<string> {
  const rest: string[] = [];
  let current = dir;
  for (;;) {
    try {
      return join(await realpath(current), ...rest.reverse());
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      const parent = dirname(current);
      if (parent === current) throw err;
      rest.push(basename(current));
      current = parent;
    }
  }
}

/** Resolves and checks the output directory against the rules on `EVAL_OUT_DIR`. */
async function outputDir(env: EvalEnv, root: string, version: string): Promise<string> {
  const live = env.EVAL_ENGINE !== "replay";
  if (env.EVAL_OUT_DIR === undefined) {
    return live
      ? join(root, "evals", "results", version)
      : await mkdtemp(join(tmpdir(), "prc-evals-"));
  }
  const dir = await realDir(resolve(root, env.EVAL_OUT_DIR));
  const realRoot = await realDir(root);
  const tmp = await realDir(tmpdir());
  if (!inside(realRoot, dir) && !inside(tmp, dir)) {
    throw new Error(MESSAGES.outsideRoots);
  }
  if (!live && inside(join(realRoot, "evals", "results"), dir)) {
    throw new Error(MESSAGES.replayInResults);
  }
  return dir;
}

/**
 * `pnpm evals`: loads the subset, runs it on `EVAL_ENGINE` and writes the summary. A smoke run is
 * written as `<model>.smoke.json` and a run that did not finish as `*.partial.json`, so only a
 * complete full live run produces the canonical `evals/results/<version>/<model>.json`. A live run
 * in which every attempt failed as `engine_unavailable` throws and writes nothing; a live run in
 * which no attempt produced a valid output is written only as `*.partial.json`, with
 * `stopReason: "no_valid_output"`, so the suite fails.
 */
export async function runSuite(
  rawEnv: NodeJS.ProcessEnv,
  overrides: Partial<RunEvalOptions> & { root?: string } = {},
): Promise<SuiteOutcome> {
  const { root: rootOverride, ...runOverrides } = overrides;
  const env = EvalEnv.parse(rawEnv);
  const root = resolve(rootOverride ?? REPO_ROOT);
  const live = env.EVAL_ENGINE !== "replay";
  const key = rawEnv.ANTHROPIC_API_KEY_DEMO;
  // claude-cli uses the local Claude Code subscription, not an API key (ADR-050).
  const needsKey = live && env.EVAL_ENGINE !== "claude-cli";
  if (needsKey && (key === undefined || key === "")) throw new Error(MESSAGES.noKey);

  const dataset = await loadDataset({ version: env.EVAL_DATASET, subset: env.EVAL_SUBSET, root });
  if (dataset.cases.length === 0) throw new Error(`No ${env.EVAL_SUBSET} cases in the dataset.`);
  // Check the output location before spending anything.
  const outDir = await outputDir(env, root, dataset.version);
  const heldout = dataset.manifest.role === "heldout";
  const ledgerFile = join(root, "evals", "results", dataset.version, "ledger.json");
  if (heldout && live) {
    if (env.EVAL_SUBSET !== "full") throw new Error(MESSAGES.heldoutSubset);
    if (env.EVAL_CONFIG_ID === undefined) throw new Error(MESSAGES.heldoutNeedsId);
    const ledger = await readLedger(ledgerFile);
    if (ledger.runs.some((r) => r.configId === env.EVAL_CONFIG_ID)) {
      throw new Error(MESSAGES.heldoutRepeat);
    }
    // Reserve the id before spending: a stopped or crashed run still burns it.
    await mkdir(dirname(ledgerFile), { recursive: true });
    ledger.runs.push({
      configId: env.EVAL_CONFIG_ID,
      model: env.EVAL_MODEL,
      at: new Date().toISOString(),
    });
    await writeFile(ledgerFile, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
  }

  const outcome = await runEval({
    cases: dataset.cases,
    trials: env.EVAL_TRIALS,
    model: env.EVAL_MODEL,
    engineKind: env.EVAL_ENGINE,
    engineFor: engineFactory(env.EVAL_ENGINE, resolve(root, env.EVAL_RECORDINGS_DIR), {
      critic: env.EVAL_CRITIC,
    }),
    targetFor: (c) => fixtureTarget(dataset.dir, c.id),
    datasetVersion: dataset.version,
    // Live runs are labelled with the engine's prompt version unless overridden; `evals:publish`
    // refuses results whose version is not the current PROMPT_VERSION.
    promptVersion: env.EVAL_PROMPT_VERSION ?? (live ? PROMPT_VERSION : "replay"),
    maxUsd: env.EVAL_MAX_USD,
    concurrency: env.EVAL_CONCURRENCY,
    apiKey: live && key !== undefined ? new Secret(key) : undefined,
    gitSha: env.GITHUB_SHA ?? localGitSha(root),
    ...runOverrides,
  });
  if (outcome.summary === null) return { ...outcome, file: null, report: null };
  if (live && outcome.summary.results.every((r) => r.errorCode === "engine_unavailable")) {
    throw new Error(MESSAGES.unavailable);
  }
  const final =
    live && !outcome.stopped && outcome.summary.results.every((r) => !r.validOutput)
      ? { ...outcome, stopped: true, stopReason: "no_valid_output" as const }
      : outcome;

  const file = resultsFile(outDir, env.EVAL_MODEL, {
    smoke: env.EVAL_SUBSET === "smoke",
    partial: final.stopped,
  });
  await writeSummary(file, outcome.summary);
  if (live) {
    const reviewsFile = file.replace(/\.json$/, ".reviews.json");
    await writeFile(
      reviewsFile,
      `${JSON.stringify(
        {
          promptVersion: outcome.summary.promptVersion,
          critic: env.EVAL_CRITIC,
          configId: env.EVAL_CONFIG_ID ?? null,
          reviews: Object.fromEntries(outcome.reviews),
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  }
  return { ...final, file, report: formatReport(outcome.summary) };
}
