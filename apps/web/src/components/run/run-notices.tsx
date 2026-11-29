import { ErrorState, buttonClass } from "@/components/ui/states";
import { StatusPill } from "@/components/ui/status-pill";
import { errorMessage, isRetryable, type RunViewState } from "@/lib/run-stream";

const MAX_LISTED_FILES = 20;
const MAX_FILE_CHARS = 200;

const STEP_TEXT = {
  loading: "Loading the pull request",
  reviewing: "Reviewing the changes",
  validating: "Validating the review",
  repairing: "Repairing the review output",
} as const;

const STATUS_TEXT = {
  running: "Running",
  succeeded: "Finished",
  failed: "Failed",
  capped: "Stopped at a limit",
  timed_out: "Timed out",
  invalid_output: "Invalid output",
  cancelled: "Cancelled",
} as const;

export function progressText(s: Pick<RunViewState, "phase" | "step" | "status">): string {
  switch (s.phase) {
    case "idle":
      return "";
    case "connecting":
      return "Connecting";
    case "streaming":
      return s.step ? STEP_TEXT[s.step] : "Running";
    default:
      return s.status ? STATUS_TEXT[s.status] : "Failed";
  }
}

/** The single polite live region for run progress. */
export function RunStatusLive({ state }: { state: RunViewState }) {
  const text = progressText(state);
  return (
    <p role="status" aria-live="polite" className="text-sm font-medium text-fg">
      {text}
      {state.phase === "streaming" || state.phase === "connecting" ? "…" : ""}
    </p>
  );
}

/** Shown when files were skipped, even when `partial` is false. */
export function RunNotices({
  partial,
  skippedFiles,
}: Pick<RunViewState, "partial" | "skippedFiles">) {
  if (!partial && skippedFiles.length === 0) return null;
  const listed = skippedFiles.slice(0, MAX_LISTED_FILES);
  return (
    <div role="note" className="rounded-panel border border-line bg-surface p-3 text-sm text-fg-2">
      <p className="mb-1">
        <StatusPill tone="warning" icon="▲" label="Partial review" />
      </p>
      {partial && <p>This pull request was only partly loaded, so the review may be incomplete.</p>}
      {skippedFiles.length > 0 && (
        <>
          <p>
            {skippedFiles.length} {skippedFiles.length === 1 ? "file was" : "files were"} skipped:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {listed.map((f, i) => (
              <li key={i} className="font-mono text-xs break-all">
                {f.slice(0, MAX_FILE_CHARS)}
              </li>
            ))}
          </ul>
          {skippedFiles.length > listed.length && (
            <p className="mt-1 text-xs">and {skippedFiles.length - listed.length} more</p>
          )}
        </>
      )}
    </div>
  );
}

export function RunErrorState({
  error,
  onRetry,
}: {
  error: NonNullable<RunViewState["error"]>;
  onRetry?: () => void;
}) {
  const reset = error.resetAt ? new Date(error.resetAt) : null;
  return (
    <ErrorState
      title="Run failed"
      action={
        onRetry && isRetryable(error.kind) ? (
          <button type="button" onClick={onRetry} className={buttonClass("secondary")}>
            Try again
          </button>
        ) : undefined
      }
    >
      <p>{errorMessage(error.kind)}</p>
      {reset && !Number.isNaN(reset.getTime()) && (
        <p className="mt-1 font-mono text-xs">
          Resets at {reset.toISOString().replace("T", " ").slice(0, 16)} UTC.
        </p>
      )}
    </ErrorState>
  );
}
