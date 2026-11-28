import { ReviewResult, type RunDetail } from "@prc/shared";
import { ToolTrace } from "@/components/run";
import type { ToolCallView } from "@/lib/run-stream";
import { RunHeader } from "./run-header";
import { RunReviewClient } from "./run-review-client";

/** Fixed reasons (never DB or upstream text) for why posting is unavailable; null when eligible. */
export function postDisabledReason(run: RunDetail): string | null {
  if (run.source !== "live") return "Only live runs can be posted to GitHub.";
  if (run.status !== "succeeded") return "Only a finished review can be posted.";
  if (run.headSha === null) return "The pull request commit is unknown, so it cannot be posted.";
  return null;
}

export function toolCallViews(run: RunDetail): ToolCallView[] {
  return run.toolCalls.map((c) => ({
    seq: c.seq,
    turn: c.turn,
    tool: c.tool,
    input: c.input,
    state: c.ok ? "ok" : "failed",
    ...(c.errorCode === null ? {} : { errorCode: c.errorCode }),
    durationMs: c.durationMs,
    outputBytes: c.outputBytes,
    truncated: c.truncated,
  }));
}

/** Header stats, trace and result of one stored run. */
export function RunDetailView({ run }: { run: RunDetail }) {
  // Never trust stored JSON: only parse output reaches the result view.
  const parsed = run.result === null ? null : ReviewResult.safeParse(run.result);
  return (
    <div className="flex flex-col gap-8">
      <RunHeader run={run} />
      <section aria-label="Run trace" className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Tool trace ({run.toolCalls.length})</h2>
        <ToolTrace calls={toolCallViews(run)} />
      </section>
      {parsed?.success ? (
        <RunReviewClient
          runId={run.id}
          result={parsed.data}
          partial={run.partial}
          skippedFiles={run.skippedFiles}
          prUrl={run.prUrl}
          post={run.post}
          disabledReason={postDisabledReason(run)}
        />
      ) : (
        <p
          role="note"
          className="rounded border border-dashed border-neutral-400 p-4 text-sm"
          data-testid="no-result"
        >
          This run has no review result.
        </p>
      )}
    </div>
  );
}
