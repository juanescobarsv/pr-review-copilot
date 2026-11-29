import { ReviewResult, type RunDetail } from "@prc/shared";
import { ToolTrace } from "@/components/run";
import { EmptyState } from "@/components/ui/states";
import { Panel } from "@/components/ui/panel";
import type { ToolCallView } from "@/lib/run-stream";
import { RunHeader } from "./run-header";
import { RunReviewClient } from "./run-review-client";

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
export function RunDetailView({
  run,
  disabledReason = null,
}: {
  run: RunDetail;
  /** Fixed string from `disabledReasonFor`; null when posting is allowed. */
  disabledReason?: string | null;
}) {
  // Never trust stored JSON: only parse output reaches the result view.
  const parsed = run.result === null ? null : ReviewResult.safeParse(run.result);
  return (
    <>
      <RunHeader run={run} />
      <div className="flex flex-col gap-4">
        <Panel title={`Tool trace (${run.toolCalls.length})`} flush>
          <ToolTrace calls={toolCallViews(run)} />
        </Panel>
        {parsed?.success ? (
          <RunReviewClient
            runId={run.id}
            result={parsed.data}
            partial={run.partial}
            skippedFiles={run.skippedFiles}
            prUrl={run.prUrl}
            post={run.post}
            disabledReason={disabledReason}
          />
        ) : (
          <EmptyState title="No review result" testId="no-result">
            This run has no review result.
          </EmptyState>
        )}
      </div>
    </>
  );
}
