import type { RunViewState } from "@/lib/run-stream";
import { RunErrorState, RunNotices, RunStatusLive } from "./run-notices";
import { ToolTrace } from "./tool-trace";
import { UsageTicker } from "./usage-ticker";

export interface RunTracePanelProps {
  state: RunViewState;
  onCancel?: () => void;
  onRetry?: () => void;
}

/** Live view of one run: status, counters, notices, error and tool timeline. */
export function RunTracePanel({ state, onCancel, onRetry }: RunTracePanelProps) {
  if (state.phase === "idle") return null;
  const active = state.phase === "connecting" || state.phase === "streaming";
  return (
    <section aria-label="Run trace" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RunStatusLive state={state} />
        {active && onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded border border-neutral-500 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            Cancel run
          </button>
        )}
      </div>
      {state.title !== null && (
        <p className="break-words text-sm text-neutral-700 dark:text-neutral-300">
          {state.title.slice(0, 300)}
        </p>
      )}
      <UsageTicker
        usage={state.usage}
        costUsd={state.costUsd}
        cacheReadShare={state.cacheReadShare}
      />
      <RunNotices partial={state.partial} skippedFiles={state.skippedFiles} />
      {state.error && <RunErrorState error={state.error} onRetry={onRetry} />}
      <ToolTrace calls={state.toolCalls} />
    </section>
  );
}
