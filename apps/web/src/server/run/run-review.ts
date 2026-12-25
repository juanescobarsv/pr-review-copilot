import { createEngine } from "@prc/agent";
import { escapeHostile, type SkippingReadPort } from "@prc/mcp-server/github";
import {
  GITHUB_ERROR_MESSAGES,
  GitHubError,
  Secret,
  truncate,
  type ApiError,
  type EngineKind,
  type ModelId,
  type PullRequestRef,
  type ReviewEngine,
  type ReviewRunRequest,
  type RunErrorCode,
  type RunEvent,
} from "@prc/shared";
import { selectReviewableFiles as selectScope } from "@prc/mcp-server";
import type { Tracer } from "@opentelemetry/api";
import type { Db } from "@/db/client";
import type { ServerEnv } from "@/lib/env";
import { BudgetUnavailableError, type BudgetGuard } from "../budget";
import { getAppTracer } from "../telemetry/tracer";
import { decouple } from "./buffer";
import { finalizeFailedRun } from "./finalize";
import { resolveTarget, type RunTarget } from "./resolve-target";
import { toSseStream } from "./sse";
import { RunStoreError, createRun, setRunTraceId, withRecording } from "./store";
import { withRunSpans } from "./spans";

/** Unread events kept for a stalled client; a normal run emits a few hundred at most. */
export const MAX_BUFFERED_EVENTS = 5000;
/** Engine timeout: leaves room inside the 180 s function limit to persist and reconcile. */
export const ENGINE_TIMEOUT_MS = 170_000;
const MAX_TURNS = 12;

export const START_FAILED_MESSAGE = "The run could not be started.";
export const BUDGET_UNAVAILABLE_MESSAGE = "The budget guard is unavailable. Try again later.";
export const BUDGET_EXCEEDED_MESSAGE =
  "The daily demo budget is used up. It resets at midnight UTC.";
export const ENGINE_FAILED_MESSAGE = "The review engine failed.";
export const NO_FINISH_MESSAGE = "The review engine ended without a result.";
export const CAP_MESSAGE = "The run reached its cost cap.";
export const NOT_CONFIGURED_MESSAGE = "The review engine is not configured.";
export const LOAD_FAILED_MESSAGE = "The pull request could not be loaded.";

export interface RunDeps {
  db: Db;
  env: Pick<ServerEnv, "REVIEW_ENGINE" | "PER_RUN_CAP_USD" | "ANTHROPIC_API_KEY_DEMO">;
  budget: BudgetGuard;
  /** One read port per run (`getGitHubReadPort`). */
  getPort: (target: { ref: PullRequestRef; sampleId?: string }) => SkippingReadPort;
  /** Keeps the invocation alive for the work that outlives the response (`after`). */
  waitUntil: (work: Promise<unknown>) => void;
  now?: () => number;
  tracer?: Tracer;
  engineFor?: typeof createEngine;
}

export type StartRunResult =
  | { ok: true; runId: string; stream: ReadableStream<Uint8Array> }
  | { ok: false; status: number; error: ApiError };

const fail = (status: number, error: ApiError): StartRunResult => ({ ok: false, status, error });

const GITHUB_CODES: Record<GitHubError["code"], RunErrorCode> = {
  not_found: "github_not_found",
  forbidden: "github_forbidden",
  rate_limited: "github_rate_limited",
  unprocessable: "github_unavailable",
  request_budget_exceeded: "github_unavailable",
  network: "github_unavailable",
};

const ZERO = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** Escaped, bounded names for `pr.loaded.skippedFiles` (at most 500 names of 500 chars). */
function mergeSkipped(...lists: string[][]): string[] {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const name of list) seen.add(truncate(escapeHostile(name), 300));
  }
  return [...seen].slice(0, 500);
}

export interface PipelineInput {
  runId: string;
  target: RunTarget;
  model: ModelId;
  engine: ReviewEngine;
  engineKind: EngineKind;
  source: "live" | "recorded";
  apiKey: Secret;
  port: SkippingReadPort;
  capUsd: number;
  enforceCap: boolean;
  controller: AbortController;
  now: () => number;
}

/** Everything the run emits itself plus the engine's events, with typed GitHub failures. */
export async function* pipeline(p: PipelineInput): AsyncGenerator<RunEvent, void, undefined> {
  const startMs = p.now();
  const t = () => Math.max(0, p.now() - startMs);
  const { ref } = p.target;
  yield {
    type: "run.started",
    t: 0,
    runId: p.runId,
    pr: ref,
    model: p.model,
    engine: p.engineKind,
    source: p.source,
  };
  yield { type: "status", t: t(), phase: "loading", message: "Loading the pull request" };

  let headSha: string;
  try {
    const info = await p.port.getPullRequest(ref);
    headSha = info.headSha;
    const files = await p.port.listChangedFiles(ref, headSha);
    const scope = selectScope(files);
    const portSkipped = p.port.skippedFiles(ref);
    yield {
      type: "pr.loaded",
      t: t(),
      title: truncate(info.title, 300),
      headSha: info.headSha,
      baseSha: info.baseSha,
      repoPrivate: info.repoPrivate,
      fileCount: info.changedFiles,
      additions: info.additions,
      deletions: info.deletions,
      partial: scope.partial || portSkipped.length > 0,
      skippedFiles: mergeSkipped(scope.skippedFiles, portSkipped),
    };
  } catch (err) {
    const gh = err instanceof GitHubError ? err : undefined;
    yield {
      type: "run.finished",
      t: t(),
      status: "failed",
      errorCode: gh ? GITHUB_CODES[gh.code] : "internal",
      errorMessage: gh ? GITHUB_ERROR_MESSAGES[gh.code] : LOAD_FAILED_MESSAGE,
      turns: 0,
      usage: { ...ZERO },
      costUsd: 0,
    };
    return;
  }

  let finished = false;
  let turns = 0;
  let usage = { ...ZERO };
  let costUsd = 0;
  const terminal = (
    status: "failed" | "capped",
    errorCode: RunErrorCode,
    errorMessage: string,
  ): RunEvent => ({
    type: "run.finished",
    t: t(),
    status,
    errorCode,
    errorMessage,
    turns,
    usage,
    costUsd,
  });

  const engineEvents = p.engine.run(
    {
      runId: p.runId,
      pr: ref,
      headSha,
      model: p.model,
      apiKey: p.apiKey,
      limits: { maxTurns: MAX_TURNS, maxCostUsd: p.capUsd, timeoutMs: ENGINE_TIMEOUT_MS },
      signal: p.controller.signal,
    },
    { github: p.port },
  );
  try {
    for await (const e of engineEvents) {
      if (e.type === "usage") {
        turns = Math.max(turns, e.turn);
        usage = { ...e.total };
        costUsd = e.costUsd;
      }
      yield e;
      if (e.type === "run.finished") {
        finished = true;
        return;
      }
      if (p.enforceCap && e.type === "usage" && e.costUsd > p.capUsd) {
        // Backstop for an engine that does not enforce its own limit.
        p.controller.abort();
        finished = true;
        yield terminal("capped", "max_budget", CAP_MESSAGE);
        return;
      }
    }
  } catch {
    finished = true;
    yield terminal("failed", "internal", ENGINE_FAILED_MESSAGE);
    return;
  }
  if (!finished) yield terminal("failed", "internal", NO_FINISH_MESSAGE);
}

/** Recorded mode costs nothing: the tap rewrites every cost to 0 and keeps the tokens. */
export async function* withZeroCost(events: AsyncIterable<RunEvent>): AsyncGenerator<RunEvent> {
  for await (const e of events) {
    if (e.type === "usage") yield { ...e, costUsd: 0 };
    else if (e.type === "run.finished") {
      yield { ...e, costUsd: 0, ...(e.sdkCostUsd === undefined ? {} : { sdkCostUsd: 0 }) };
    } else yield e;
  }
}

function modelWasCalled(e: Extract<RunEvent, { type: "run.finished" }>): boolean {
  const u = e.usage;
  return e.costUsd > 0 || e.turns > 0 || u.inputTokens + u.outputTokens + u.cacheReadTokens > 0;
}

/**
 * Starts a run for a validated request: records it, reserves budget for server-key live runs and
 * returns the SSE stream. The engine pipeline runs independently of the reader (ADR-016): it is
 * pumped into a bounded buffer and kept alive through `waitUntil`, so a stalled or disconnected
 * client neither stalls nor loses the run. Nothing here forwards upstream, database or engine text.
 */
export async function startRun(
  request: ReviewRunRequest,
  receivedAtMs: number,
  deps: RunDeps,
  clientSignal?: AbortSignal,
): Promise<StartRunResult> {
  const resolved = resolveTarget(request);
  if (!resolved.ok) {
    return fail(400, {
      code: "invalid_request",
      message: "The request is invalid.",
      issues: [{ code: "custom", path: [resolved.field], message: "Unknown sample or PR" }],
    });
  }
  const { target } = resolved;
  const now = deps.now ?? Date.now;
  const recorded = request.mode === "recorded";
  const engineKind: EngineKind = recorded ? "replay" : (deps.env.REVIEW_ENGINE ?? "agent-sdk");
  const source = recorded ? "recorded" : "live";
  const model = recorded ? (target.sample?.recording.meta.model ?? request.model) : request.model;
  const keySource = request.keySource;
  const reserves = !recorded && keySource === "server";

  // Refuse before any row or reservation exists when the server key is missing (replay needs none).
  // claude-cli runs on the local subscription and needs no key (ADR-050).
  if (
    !recorded &&
    keySource === "server" &&
    engineKind !== "replay" &&
    engineKind !== "claude-cli"
  ) {
    if (!deps.env.ANTHROPIC_API_KEY_DEMO) {
      return fail(503, { code: "internal", message: NOT_CONFIGURED_MESSAGE });
    }
  }

  let runId: string;
  try {
    runId = await createRun(
      {
        prUrl: target.prUrl,
        owner: target.ref.owner,
        repo: target.ref.repo,
        prNumber: target.ref.number,
        source,
        engine: engineKind,
        model,
        keySource,
        sampleId: target.sampleId ?? null,
      },
      deps.db,
    );
  } catch (err) {
    if (!(err instanceof RunStoreError)) console.error("run create failed");
    return fail(500, { code: "internal", message: START_FAILED_MESSAGE });
  }

  const capUsd = deps.env.PER_RUN_CAP_USD;
  if (reserves) {
    try {
      const r = await deps.budget.reserve({ runId, capUsd });
      if (!r.ok) {
        await finalizeFailedRun(deps.db, runId, "budget_exceeded", BUDGET_EXCEEDED_MESSAGE);
        return fail(429, {
          code: "budget_exceeded",
          message: BUDGET_EXCEEDED_MESSAGE,
          resetAt: r.resetAt,
        });
      }
    } catch (err) {
      const unavailable = err instanceof BudgetUnavailableError;
      await finalizeFailedRun(deps.db, runId, "internal", BUDGET_UNAVAILABLE_MESSAGE);
      return fail(unavailable ? 503 : 500, {
        code: "internal",
        message: unavailable ? BUDGET_UNAVAILABLE_MESSAGE : START_FAILED_MESSAGE,
      });
    }
  }

  let lastCost = 0;
  let usageSeen = false;
  let prLoaded = false;
  let settled = false;
  const settle = async (actualUsd: number, modelCalled: boolean): Promise<void> => {
    if (!reserves || settled) return;
    settled = true;
    try {
      await deps.budget.reconcile({ runId, actualUsd, modelCalled });
    } catch {
      // The stale-reservation sweep settles it (ADR-018); never log the underlying error.
      console.error("budget reconcile failed");
    }
  };
  const controller = new AbortController();
  let stream: ReadableStream<Uint8Array>;
  try {
    clientSignal?.addEventListener("abort", () => controller.abort(), { once: true });
    const engine = (deps.engineFor ?? createEngine)(engineKind, {
      sampleId: target.sampleId,
      recording: () => target.sample?.recording ?? null,
    });
    const apiKey = recorded
      ? new Secret("recorded")
      : (request.byoKey ?? deps.env.ANTHROPIC_API_KEY_DEMO ?? new Secret("unconfigured"));

    async function* withReconcile(events: AsyncIterable<RunEvent>): AsyncGenerator<RunEvent> {
      for await (const e of events) {
        if (e.type === "pr.loaded") prLoaded = true;
        if (e.type === "usage") {
          usageSeen = true;
          lastCost = e.costUsd;
        }
        if (e.type === "run.finished") {
          // An engine crash after PR load with no usage event may still have spent money:
          // charge the cap rather than releasing it.
          const crashed =
            !usageSeen &&
            prLoaded &&
            !recorded &&
            engineKind !== "replay" &&
            e.errorCode === "internal";
          if (crashed && !modelWasCalled(e)) await settle(capUsd, true);
          else {
            // A request cut off by a cancel or the time limit may still be billed: count its
            // estimate and keep the run slot, or repeated cancels would bypass the daily limits.
            const unsettled = e.unsettledCostUsd;
            await settle(
              e.costUsd + (unsettled ?? 0),
              unsettled !== undefined || modelWasCalled(e),
            );
          }
        }
        yield e;
      }
    }

    const base = pipeline({
      runId,
      target,
      model,
      engine,
      engineKind,
      source,
      apiKey,
      port: deps.getPort({ ref: target.ref, sampleId: target.sampleId }),
      capUsd,
      enforceCap: !recorded,
      controller,
      now,
    });
    const spans = withRunSpans(
      recorded ? withZeroCost(base) : base,
      deps.tracer ?? getAppTracer(),
      now,
      (id) => void setRunTraceId(runId, id, deps.db).catch(() => undefined),
    );
    const recording = withRecording(withReconcile(spans), runId, {
      db: deps.db,
      startedAtMs: receivedAtMs,
      onPersisted: ({ ok }) => {
        if (!ok) console.error("run persist failed");
      },
    });

    const { iterable, done } = decouple(recording, {
      maxBuffered: MAX_BUFFERED_EVENTS,
      onReturn: () => controller.abort(),
    });
    deps.waitUntil(
      done
        .finally(() => {
          // The stream ended without a run.finished. Once the engine may have called the model,
          // charge what was seen, or the whole cap if no usage event arrived; never release it.
          if (usageSeen) return settle(lastCost, true);
          return prLoaded ? settle(capUsd, true) : settle(0, false);
        })
        .catch(() => console.error("run pipeline failed")),
    );
    stream = toSseStream(iterable, { onCancel: () => controller.abort() });
  } catch {
    // Nothing reached the model: fail the run and release the reservation once.
    controller.abort();
    console.error("run setup failed");
    await finalizeFailedRun(deps.db, runId, "internal", START_FAILED_MESSAGE).catch(
      () => undefined,
    );
    await settle(0, false);
    return fail(500, { code: "internal", message: START_FAILED_MESSAGE });
  }

  return { ok: true, runId, stream };
}
