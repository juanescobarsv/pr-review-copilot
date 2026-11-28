import {
  promptTokens,
  type PullRequestRef,
  type ReviewResult,
  type RunDetail,
  type RunEvent,
  type RunStatus,
  type TokenUsage,
} from "@prc/shared";
import { toErrorKind, type RunErrorKind } from "./errors";

export const MAX_TOOL_CALLS = 500;

export interface ToolCallView {
  seq: number;
  turn: number;
  tool: string;
  input: Record<string, unknown>;
  state: "running" | "ok" | "failed";
  errorCode?: string;
  durationMs?: number;
  outputBytes?: number;
  truncated?: boolean;
}

export type StreamPhase = "idle" | "connecting" | "streaming" | "done" | "error";
export type StepPhase = "loading" | "reviewing" | "validating" | "repairing";

export interface RunViewState {
  phase: StreamPhase;
  runId: string | null;
  pr: PullRequestRef | null;
  model: string | null;
  source: string | null;
  status: RunStatus | null;
  step: StepPhase | null;
  title: string | null;
  headSha: string | null;
  fileCount: number | null;
  additions: number | null;
  deletions: number | null;
  partial: boolean;
  skippedFiles: string[];
  toolCalls: ToolCallView[];
  usage: TokenUsage;
  costUsd: number;
  /** Share of prompt tokens served from cache, 0..1. */
  cacheReadShare: number;
  result: ReviewResult | null;
  repaired: boolean;
  error: { kind: RunErrorKind; resetAt?: string } | null;
}

const ZERO_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export const initialRunState: RunViewState = {
  phase: "idle",
  runId: null,
  pr: null,
  model: null,
  source: null,
  status: null,
  step: null,
  title: null,
  headSha: null,
  fileCount: null,
  additions: null,
  deletions: null,
  partial: false,
  skippedFiles: [],
  toolCalls: [],
  usage: ZERO_USAGE,
  costUsd: 0,
  cacheReadShare: 0,
  result: null,
  repaired: false,
  error: null,
};

export type RunAction =
  | { type: "reset" }
  | { type: "connecting" }
  | { type: "event"; event: RunEvent }
  | { type: "error"; kind: RunErrorKind; resetAt?: string }
  | { type: "cancelled" };

export function cacheReadShare(u: TokenUsage): number {
  const total = promptTokens(u);
  return total > 0 ? u.cacheReadTokens / total : 0;
}

const isTerminal = (s: RunViewState) => s.phase === "done" || s.phase === "error";

export function runReducer(state: RunViewState, action: RunAction): RunViewState {
  switch (action.type) {
    case "reset":
      return initialRunState;
    case "connecting":
      return { ...initialRunState, phase: "connecting" };
    case "cancelled":
      return isTerminal(state)
        ? state
        : { ...state, phase: "done", status: "cancelled", step: null };
    case "error":
      if (isTerminal(state)) return state;
      return {
        ...state,
        phase: "error",
        step: null,
        error: { kind: action.kind, ...(action.resetAt ? { resetAt: action.resetAt } : {}) },
      };
    case "event":
      return isTerminal(state) ? state : applyEvent(state, action.event);
  }
}

function applyEvent(s: RunViewState, e: RunEvent): RunViewState {
  switch (e.type) {
    case "run.started":
      return {
        ...s,
        phase: "streaming",
        runId: e.runId,
        pr: e.pr,
        model: e.model,
        source: e.source,
        status: "running",
      };
    case "pr.loaded":
      return {
        ...s,
        title: e.title,
        headSha: e.headSha,
        fileCount: e.fileCount,
        additions: e.additions,
        deletions: e.deletions,
        partial: e.partial,
        skippedFiles: e.skippedFiles,
      };
    case "status":
      return { ...s, phase: "streaming", step: e.phase };
    case "tool.started": {
      if (s.toolCalls.length >= MAX_TOOL_CALLS || s.toolCalls.some((c) => c.seq === e.seq)) {
        return s;
      }
      const call: ToolCallView = {
        seq: e.seq,
        turn: e.turn,
        tool: e.tool,
        input: e.input,
        state: "running",
      };
      return { ...s, toolCalls: [...s.toolCalls, call].sort((a, b) => a.seq - b.seq) };
    }
    case "tool.finished": {
      if (!s.toolCalls.some((c) => c.seq === e.seq)) return s;
      return {
        ...s,
        toolCalls: s.toolCalls.map((c) =>
          c.seq === e.seq
            ? {
                ...c,
                state: e.ok ? "ok" : "failed",
                ...(e.errorCode ? { errorCode: e.errorCode } : {}),
                durationMs: e.durationMs,
                outputBytes: e.outputBytes,
                truncated: e.truncated,
              }
            : c,
        ),
      };
    }
    case "usage":
      // `total` and `costUsd` are cumulative: replace, never add.
      return { ...s, usage: e.total, costUsd: e.costUsd, cacheReadShare: cacheReadShare(e.total) };
    case "result":
      return { ...s, result: e.result, repaired: e.repaired };
    case "run.finished": {
      const failed = e.status !== "succeeded" && e.status !== "cancelled";
      return {
        ...s,
        phase: failed ? "error" : "done",
        status: e.status,
        step: null,
        usage: e.usage,
        costUsd: e.costUsd,
        cacheReadShare: cacheReadShare(e.usage),
        error: failed ? { kind: toErrorKind(e.errorCode ?? statusCode(e.status)) } : null,
      };
    }
  }
}

function statusCode(status: RunStatus): string {
  switch (status) {
    case "timed_out":
      return "timeout";
    case "invalid_output":
      return "invalid_output";
    case "capped":
      return "max_budget";
    default:
      return "internal";
  }
}

/** Tool calls of a stored run, shaped like live state so `ToolTrace` renders both. */
export function toolCallsFromDetail(detail: Pick<RunDetail, "toolCalls">): ToolCallView[] {
  return detail.toolCalls.slice(0, MAX_TOOL_CALLS).map((c) => ({
    seq: c.seq,
    turn: c.turn,
    tool: c.tool,
    input: c.input,
    state: c.ok ? "ok" : "failed",
    ...(c.errorCode ? { errorCode: c.errorCode } : {}),
    durationMs: c.durationMs,
    outputBytes: c.outputBytes,
    truncated: c.truncated,
  }));
}
