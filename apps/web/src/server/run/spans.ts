import { context, SpanStatusCode, trace, type Span, type Tracer } from "@opentelemetry/api";
import { RunErrorCode, type RunEvent } from "@prc/shared";
import { filterSpanAttributes, getAppTracer } from "@/server/telemetry/tracer";

type Attrs = Record<string, unknown>;

function setAttrs(span: Span, attrs: Attrs): void {
  // Allowlist at the source too; the exporter wrapper filters again (ADR-024).
  span.setAttributes(filterSpanAttributes(attrs));
}

/**
 * Tool names the agent can call. A model may request any name, so anything else is exported as
 * `other`. Mirrors the T09/T18 tool registry (the six PRD tools); T18 must keep it in sync.
 */
export const KNOWN_TOOLS: ReadonlySet<string> = new Set([
  "get_pr_overview",
  "get_pr_diff",
  "get_file_content",
  "find_related_files",
  "get_past_review_comments",
  "get_ownership",
]);
const safeToolName = (tool: string): string => (KNOWN_TOOLS.has(tool) ? tool : "other");
const safeErrorCode = (code: string | undefined): string | undefined =>
  code === undefined ? undefined : RunErrorCode.safeParse(code).success ? code : "other";

const FAILED = new Set(["failed", "capped", "timed_out", "invalid_output", "cancelled"]);

/**
 * Derives `review.run`, `review.turn` and `review.tool_call` spans from the event stream. Events
 * pass through unchanged. Attributes carry names, counts, tokens and cost only: never tool input,
 * output, prompt text or key material. Spans left open (cancelled stream) are ended as errors.
 */
export async function* withRunSpans(
  events: AsyncIterable<RunEvent>,
  tracer: Tracer = getAppTracer(),
  now: () => number = Date.now,
  /** Called once with the run span's trace id (pass it to `setRunTraceId`). */
  onTraceId?: (traceId: string) => void,
): AsyncGenerator<RunEvent, void, undefined> {
  const startMs = now();
  let firstEventMs: number | null = null;
  let run: Span | undefined;
  let runCtx = context.active();
  let model: string | undefined;
  let finished = false;
  let comments = 0;
  let risk: number | undefined;
  let repaired = false;
  let partial = false;
  let prevCost = 0;
  const turns = new Map<number, Span>();
  const tools = new Map<number, Span>();

  const ensureRun = (): Span => {
    if (!run) {
      run = tracer.startSpan("review.run", { startTime: startMs });
      runCtx = trace.setSpan(context.active(), run);
      try {
        onTraceId?.(run.spanContext().traceId);
      } catch {
        // A callback must not break the stream.
      }
    }
    return run;
  };
  // Engines emit `usage` after the turn's tools; a turn that already ended is never reopened.
  const endedTurns = new Set<number>();
  const ensureTurn = (turn: number): Span | undefined => {
    if (endedTurns.has(turn)) return undefined;
    let s = turns.get(turn);
    if (!s) {
      ensureRun();
      s = tracer.startSpan("review.turn", { startTime: now() }, runCtx);
      setAttrs(s, { "review.turn": turn, "review.model": model });
      turns.set(turn, s);
    }
    return s;
  };

  try {
    for await (const e of events) {
      firstEventMs ??= Math.max(0, now() - startMs);
      const root = ensureRun();
      switch (e.type) {
        case "run.started":
          model = e.model;
          setAttrs(root, {
            "review.run_id": e.runId,
            "review.model": e.model,
            "review.engine": e.engine,
            "review.source": e.source,
          });
          break;
        case "pr.loaded":
          partial = e.partial;
          break;
        case "tool.started": {
          const turn = ensureTurn(e.turn);
          const parent = turn ? trace.setSpan(context.active(), turn) : runCtx;
          const span = tracer.startSpan("review.tool_call", { startTime: now() }, parent);
          setAttrs(span, {
            "review.tool.name": safeToolName(e.tool),
            "review.tool.seq": e.seq,
          });
          tools.set(e.seq, span);
          break;
        }
        case "tool.finished": {
          const span = tools.get(e.seq);
          if (span) {
            setAttrs(span, {
              "review.tool.ok": e.ok,
              "review.tool.duration_ms": e.durationMs,
              "review.tool.output_bytes": e.outputBytes,
              "review.tool.truncated": e.truncated,
              "review.tool.error_code": safeErrorCode(e.errorCode),
            });
            if (!e.ok) span.setStatus({ code: SpanStatusCode.ERROR });
            span.end(now());
            tools.delete(e.seq);
          }
          break;
        }
        case "usage": {
          const span = ensureTurn(e.turn);
          if (span) {
            setAttrs(span, {
              "review.input_tokens": e.request.inputTokens,
              "review.output_tokens": e.request.outputTokens,
              "review.cache_read_tokens": e.request.cacheReadTokens,
              "review.cache_write_tokens": e.request.cacheWriteTokens,
              "review.cost_usd": Math.max(0, e.costUsd - prevCost),
            });
            span.end(now());
            turns.delete(e.turn);
            endedTurns.add(e.turn);
          }
          prevCost = e.costUsd;
          break;
        }
        case "result":
          comments = e.result.comments.length;
          risk = e.result.riskScore;
          repaired = e.repaired;
          break;
        case "run.finished": {
          finished = true;
          // Anything still open at the terminal event ends with it.
          for (const s of tools.values()) s.end(now());
          tools.clear();
          for (const s of turns.values()) s.end(now());
          turns.clear();
          setAttrs(root, {
            "review.status": e.status,
            "review.error_code": e.errorCode,
            "review.turns": e.turns,
            "review.input_tokens": e.usage.inputTokens,
            "review.output_tokens": e.usage.outputTokens,
            "review.cache_read_tokens": e.usage.cacheReadTokens,
            "review.cache_write_tokens": e.usage.cacheWriteTokens,
            "review.cost_usd": e.costUsd,
            "review.sdk_cost_usd": e.sdkCostUsd,
            "review.comment_count": comments,
            "review.risk_score": risk,
            "review.repaired": repaired,
            "review.partial": partial,
            "review.latency_ms": now() - startMs,
            "review.first_event_ms": firstEventMs,
          });
          if (FAILED.has(e.status)) root.setStatus({ code: SpanStatusCode.ERROR });
          root.end(now());
          break;
        }
        default:
          break;
      }
      yield e;
    }
  } finally {
    if (run && !finished) {
      for (const s of tools.values()) {
        s.setStatus({ code: SpanStatusCode.ERROR });
        s.end(now());
      }
      for (const s of turns.values()) s.end(now());
      setAttrs(run, { "review.status": "cancelled", "review.latency_ms": now() - startMs });
      run.setStatus({ code: SpanStatusCode.ERROR });
      run.end(now());
    }
  }
}
