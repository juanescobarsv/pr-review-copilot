import type { RunViewState } from "@/lib/run-stream";
import { Panel } from "@/components/ui/panel";
import { buttonClass } from "@/components/ui/states";
import { RunErrorState, RunNotices, RunStatusLive } from "./run-notices";
import { ToolTrace } from "./tool-trace";
import { UsageTicker } from "./usage-ticker";

export interface RunTracePanelProps {
  state: RunViewState;
  onCancel?: () => void;
  onRetry?: () => void;
}

/** Live view of one run: status, counters, notices, error and tool waterfall. */
export function RunTracePanel({ state, onCancel, onRetry }: RunTracePanelProps) {
  if (state.phase === "idle") return null;
  const active = state.phase === "connecting" || state.phase === "streaming";
  return (
    <Panel
      title="Run trace"
      meta={<RunStatusLive state={state} />}
      actions={
        active && onCancel ? (
          <button type="button" onClick={onCancel} className={buttonClass("secondary")}>
            Cancel run
          </button>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {state.title !== null && (
          <p className="text-sm break-words text-fg-2">{state.title.slice(0, 300)}</p>
        )}
        <UsageTicker
          usage={state.usage}
          costUsd={state.costUsd}
          cacheReadShare={state.cacheReadShare}
        />
        <RunNotices partial={state.partial} skippedFiles={state.skippedFiles} />
        {state.error && <RunErrorState error={state.error} onRetry={onRetry} />}
        <div className="-mx-3 -mb-3 border-t border-line">
          <ToolTrace calls={state.toolCalls} />
        </div>
      </div>
    </Panel>
  );
}
