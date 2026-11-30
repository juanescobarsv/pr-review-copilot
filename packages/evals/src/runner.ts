import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  CaseId,
  DEFAULT_RUN_LIMITS,
  EvalRunSummary,
  ReviewResult,
  RunErrorCode,
  Secret,
  TokenUsage,
  type EngineKind,
  type EvalCase,
  type EvalCaseResult,
  type GitHubReadPort,
  type GitSha,
  type ModelId,
  type PullRequestRef,
  type ReviewEngine,
  type RunLimits,
} from "@prc/shared";
import {
  createEngine,
  Recording,
  type CreateEngineOptions,
  type RecordingRequest,
} from "@prc/agent";
import { FixtureGitHubAdapter } from "@prc/mcp-server/github";
import { loadFixtureDir } from "@prc/mcp-server/github/fs";
import { scoreCase, summarize, type ObservedRun } from "./scoring.js";

const ZERO: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** Run-level failures worth another attempt after a backoff (API overload, GitHub hiccups). */
export const RETRIABLE_ERRORS: ReadonlySet<string> = new Set([
  "model_error",
  "github_rate_limited",
  "github_unavailable",
]);

/** Float slack when comparing the remaining budget with a per-run cap. */
const BUDGET_EPSILON_USD = 1e-12;

/** Extra time the runner waits past the engine's own timeout before aborting it. */
const ABORT_GRACE_MS = 30_000;

/** Largest recording file the replay resolver reads. */
const MAX_RECORDING_BYTES = 2_000_000;

/** Placeholder key for the replay engine, which ignores it. */
const REPLAY_KEY = "replay-engine-ignores-this-key";

export interface FixtureTarget {
  github: GitHubReadPort;
  pr: PullRequestRef;
  headSha: GitSha;
}

/** Builds the fixture adapter for one case from `base/` plus `cases/<id>/head/`. */
export async function fixtureTarget(datasetDir: string, caseId: string): Promise<FixtureTarget> {
  const fixture = await loadFixtureDir(datasetDir, caseId);
  const github = new FixtureGitHubAdapter([fixture]);
  const info = await github.getPullRequest(fixture.ref);
  return { github, pr: fixture.ref, headSha: info.headSha };
}

/**
 * Resolves `<dir>/<sampleId>.json` for the replay engine. A missing, oversized or invalid file, or
 * a recording captured for another case or model, resolves to null, so the run fails as
 * `no_recording` instead of scoring someone else's output.
 */
export function recordingsResolver(dir: string) {
  return async (request: RecordingRequest): Promise<Recording | null> => {
    const id = CaseId.safeParse(request.sampleId);
    if (!id.success) return null;
    const file = join(dir, `${id.data}.json`);
    let raw: unknown;
    try {
      if ((await stat(file)).size > MAX_RECORDING_BYTES) return null;
      raw = JSON.parse(await readFile(file, "utf8"));
    } catch {
      return null;
    }
    const parsed = Recording.safeParse(raw);
    if (!parsed.success) return null;
    const { meta } = parsed.data;
    if (meta.sampleId !== id.data || meta.model !== request.model) return null;
    return parsed.data;
  };
}

/** One engine per case: replay gets the case's recording, live engines come from the factory. */
export function engineFactory(
  kind: EngineKind,
  recordingsDir: string,
  cli?: CreateEngineOptions["cli"],
) {
  const recording = recordingsResolver(recordingsDir);
  return (evalCase: EvalCase): ReviewEngine =>
    kind === "replay"
      ? createEngine("replay", { recording, sampleId: evalCase.id })
      : createEngine(kind, { cli });
}

interface CollectInput {
  engine: ReviewEngine;
  target: FixtureTarget;
  runId: string;
  model: ModelId;
  apiKey: Secret;
  limits: RunLimits;
  now: () => number;
  /** Aborts the run from outside (another job failed). */
  signal?: AbortSignal;
}

/** A finite, non-negative cost, or null when the engine reported something else. */
function validCost(x: unknown): number | null {
  return typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null;
}

/**
 * Drains one engine run. Events are typed, not trusted: the result counts only when the run
 * succeeded and the payload parses as `ReviewResult`; usage must parse as `TokenUsage`; the error
 * code must be a `RunErrorCode`. An engine that throws, or ends without `run.finished`, is a failed
 * run. `costUsd` is NaN when the engine never reported a valid cost, so the caller can fail closed.
 */
export async function collectRun(input: CollectInput): Promise<ObservedRun> {
  const started = input.now();
  const timeout = AbortSignal.timeout(input.limits.timeoutMs + ABORT_GRACE_MS);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  let firstEventMs: number | null = null;
  let result: ReviewResult | null = null;
  let repaired = false;
  let usage: TokenUsage = ZERO;
  let costUsd: number = Number.NaN;
  let sdkCostUsd: number | null = null;
  let finished: { status: ObservedRun["status"]; errorCode: string | null } | null = null;
  const takeUsage = (u: unknown) => {
    const parsed = TokenUsage.safeParse(u);
    usage = parsed.success ? parsed.data : ZERO;
  };
  try {
    const events = input.engine.run(
      {
        runId: input.runId,
        pr: input.target.pr,
        headSha: input.target.headSha,
        model: input.model,
        apiKey: input.apiKey,
        limits: input.limits,
        signal,
      },
      { github: input.target.github },
    );
    for await (const e of events) {
      firstEventMs ??= input.now() - started;
      if (e.type === "usage") {
        takeUsage(e.total);
        costUsd = validCost(e.costUsd) ?? Number.NaN;
      } else if (e.type === "result") {
        const parsed = ReviewResult.safeParse(e.result);
        result = parsed.success ? parsed.data : null;
        repaired = e.repaired === true;
      } else if (e.type === "run.finished") {
        takeUsage(e.usage);
        costUsd = validCost(e.costUsd) ?? Number.NaN;
        sdkCostUsd = validCost(e.sdkCostUsd);
        const code = RunErrorCode.safeParse(e.errorCode);
        finished = {
          status: e.status,
          errorCode: e.errorCode === undefined ? null : code.success ? code.data : "internal",
        };
        break;
      }
    }
  } catch {
    finished = null;
  }
  const status = finished?.status ?? "failed";
  return {
    status,
    result: status === "succeeded" ? result : null,
    repaired,
    usage: { ...usage },
    costUsd,
    sdkCostUsd,
    latencyMs: input.now() - started,
    firstEventMs,
    errorCode: finished === null ? "internal" : finished.errorCode,
  };
}

export interface RunEvalOptions {
  cases: readonly EvalCase[];
  trials: number;
  model: ModelId;
  engineKind: EngineKind;
  engineFor: (evalCase: EvalCase) => ReviewEngine;
  targetFor: (evalCase: EvalCase) => Promise<FixtureTarget>;
  datasetVersion: string;
  promptVersion: string;
  /**
   * Hard spend bound for live engines. Every attempt reserves its full per-run cap
   * `min(limits.maxCostUsd, maxUsd / concurrency)` before it starts and receives that as its own
   * `limits.maxCostUsd`; it starts only while that cap fits in `maxUsd - spent - reserved`, and the
   * reservation is reconciled to the reported cost when the attempt ends. A budget stop happens
   * only when nothing is in flight, so it never aborts a run. Total spend therefore stays <= `maxUsd` as long as engines honour their per-run
   * cap. An invalid (non-finite or negative) reported cost is charged as the full reservation and
   * stops the run. Replay costs nothing, so its recorded cost is not metered.
   */
  maxUsd: number;
  /** Required for live API engines; replay and claude-cli get a placeholder. */
  apiKey?: Secret;
  concurrency?: number;
  /** Extra attempts for a run that failed with a `RETRIABLE_ERRORS` code. */
  retries?: number;
  backoffMs?: number;
  limits?: RunLimits;
  gitSha?: string | null;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Timestamp for `createdAt`; injectable for tests. */
  clock?: () => Date;
}

/**
 * Why the run ended: every (case, trial) scored, the cost cap, an invalid cost report (fail
 * closed) or a harness error (dataset or fixture failure; in-flight runs were aborted).
 */
export type StopReason =
  | "complete"
  | "budget"
  | "cost_unknown"
  | "harness_error"
  /** Set by the suite: a live run in which no attempt produced a valid output. */
  | "no_valid_output";

export interface RunEvalOutcome {
  /** Null when no case finished all of its trials. */
  summary: EvalRunSummary | null;
  /** Anything but `complete`: some (case, trial) pairs did not run. */
  stopped: boolean;
  stopReason: StopReason;
  /** Cases left out of the summary because not all of their trials ran. */
  skippedCaseIds: string[];
  /** Metered spend across every attempt, retries included (always 0 for replay). */
  totalCostUsd: number;
  /** Cost the runs reported, metered or not (replay: the recorded cost). */
  reportedCostUsd: number;
  attempts: number;
  /** Case whose harness step threw, when `stopReason` is `harness_error`. */
  failedCaseId: string | null;
  /** The parsed review of each scored `caseId#trial` (absent when the run had no valid output). */
  reviews: Map<string, ReviewResult>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Runs every (case, trial) through its engine with the fixture adapter, `concurrency` at a time,
 * retrying retriable failures with exponential backoff, inside the hard spend bound described on
 * `maxUsd`. A harness error aborts in-flight runs and starts no new ones. Only cases whose trials
 * all ran are summarized, so `results.length === cases * trials` always holds.
 */
export async function runEval(options: RunEvalOptions): Promise<RunEvalOutcome> {
  const metered = options.engineKind !== "replay";
  // claude-cli bills the local subscription; its API-equivalent cost is still metered.
  if (metered && options.apiKey === undefined && options.engineKind !== "claude-cli") {
    throw new Error("A live eval engine needs an API key.");
  }
  if (!(options.maxUsd > 0) || !Number.isFinite(options.maxUsd)) {
    throw new RangeError("maxUsd must be a positive finite number");
  }
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const retries = options.retries ?? 2;
  const backoffMs = options.backoffMs ?? 2_000;
  const base = options.limits ?? DEFAULT_RUN_LIMITS;
  const apiKey = options.apiKey ?? new Secret(REPLAY_KEY);

  const jobs = options.cases.flatMap((evalCase) =>
    Array.from({ length: options.trials }, (_, i) => ({ evalCase, trial: i + 1 })),
  );
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, jobs.length));
  const perRunCap = Math.min(base.maxCostUsd, options.maxUsd / concurrency);
  const abort = new AbortController();
  const results = new Map<string, EvalCaseResult>();
  const reviews = new Map<string, ReviewResult>();
  const targets = new Map<string, Promise<FixtureTarget>>();
  let spent = 0;
  let reserved = 0;
  // Metered attempts holding a reservation. An integer, so float residue in `reserved` can never
  // make the runner wait for an attempt that does not exist.
  let inFlight = 0;
  let reported = 0;
  let attempts = 0;
  let stopReason: StopReason = "complete";
  let failedCaseId: string | null = null;
  let next = 0;
  let waiters: (() => void)[] = [];

  const halt = (reason: Exclude<StopReason, "complete">) => {
    if (stopReason === "complete") stopReason = reason;
    if (reason !== "budget") abort.abort();
    const ws = waiters;
    waiters = [];
    for (const w of ws) w();
  };
  const halted = () => stopReason !== "complete";

  /** Reserves budget for one attempt; null means stop (the run is halted). */
  const reserve = async (): Promise<number | null> => {
    if (!metered) return halted() ? null : base.maxCostUsd;
    for (;;) {
      if (halted()) return null;
      const available = options.maxUsd - spent - reserved;
      // Never start an attempt with less than its full per-run cap: a cramped cap would end the
      // last run as capped and score it invalid. Wait for in-flight attempts to settle; once
      // nothing is in flight and a full cap no longer fits, stop on budget.
      if (available + BUDGET_EPSILON_USD < perRunCap) {
        if (inFlight > 0) {
          await new Promise<void>((r) => waiters.push(r));
          continue;
        }
        halt("budget");
        return null;
      }
      reserved += perRunCap;
      inFlight++;
      return perRunCap;
    }
  };
  const settle = (amount: number, charged: number) => {
    if (metered) {
      inFlight--;
      reserved = inFlight === 0 ? 0 : reserved - amount;
      spent += charged;
    }
    const ws = waiters;
    waiters = [];
    for (const w of ws) w();
  };

  const runJob = async (job: (typeof jobs)[number]): Promise<void> => {
    const id = job.evalCase.id;
    let target = targets.get(id);
    if (target === undefined) {
      target = options.targetFor(job.evalCase);
      targets.set(id, target);
    }
    const resolved = await target;
    for (let attempt = 0; ; attempt++) {
      const amount = await reserve();
      if (amount === null) return;
      attempts++;
      let run: ObservedRun;
      try {
        run = await collectRun({
          engine: options.engineFor(job.evalCase),
          target: resolved,
          runId: `eval-${id}-t${job.trial}-a${attempt + 1}`,
          model: options.model,
          apiKey,
          limits: { ...base, maxCostUsd: amount },
          now,
          signal: abort.signal,
        });
      } catch (err) {
        // Only `engineFor` can throw here (collectRun catches engine errors); nothing ran.
        settle(amount, 0);
        throw err;
      }
      const cost = validCost(run.costUsd);
      // Fail closed: an unknown cost is charged as the whole reservation and stops the run.
      settle(amount, cost ?? amount);
      reported += cost ?? 0;
      if (cost === null) {
        const charged = metered ? amount : 0;
        const failed = { ...run, status: "failed" as const, result: null, costUsd: charged };
        results.set(
          `${id}#${job.trial}`,
          scoreCase(job.evalCase, { ...failed, errorCode: "internal" }, job.trial),
        );
        if (metered) halt("cost_unknown");
        return;
      }
      const retriable = run.errorCode !== null && RETRIABLE_ERRORS.has(run.errorCode);
      if (!retriable || attempt >= retries || halted()) {
        results.set(`${id}#${job.trial}`, scoreCase(job.evalCase, run, job.trial));
        if (run.result !== null) reviews.set(`${id}#${job.trial}`, run.result);
        return;
      }
      await sleep(backoffMs * 2 ** attempt);
    }
  };

  const worker = async () => {
    while (next < jobs.length && !halted()) {
      const job = jobs[next++];
      if (job === undefined) continue;
      try {
        await runJob(job);
      } catch {
        failedCaseId ??= job.evalCase.id;
        halt("harness_error");
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  const complete: EvalCaseResult[] = [];
  const skippedCaseIds: string[] = [];
  for (const evalCase of options.cases) {
    const trials = Array.from({ length: options.trials }, (_, i) =>
      results.get(`${evalCase.id}#${i + 1}`),
    );
    if (trials.every((r) => r !== undefined)) complete.push(...(trials as EvalCaseResult[]));
    else skippedCaseIds.push(evalCase.id);
  }

  const summary =
    complete.length === 0
      ? null
      : EvalRunSummary.parse({
          datasetVersion: options.datasetVersion,
          model: options.model,
          engine: options.engineKind,
          promptVersion: options.promptVersion,
          trials: options.trials,
          // A replayed run is not a fresh model run, so its scores are never published (ADR-022).
          synthetic: !metered,
          gitSha: options.gitSha ?? null,
          createdAt: (options.clock?.() ?? new Date()).toISOString(),
          cases: complete.length / options.trials,
          metrics: summarize(complete),
          results: complete,
        });
  return {
    summary,
    stopped: stopReason !== "complete",
    stopReason,
    skippedCaseIds,
    totalCostUsd: spent,
    reportedCostUsd: reported,
    attempts,
    failedCaseId,
    reviews,
  };
}
