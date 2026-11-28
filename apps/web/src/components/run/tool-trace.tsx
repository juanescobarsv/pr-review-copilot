import type { ToolCallView } from "@/lib/run-stream";

const MAX_INPUT_CHARS = 1000;
const MAX_TOOL_NAME_CHARS = 100;
const MAX_VISIBLE_CALLS = 200;

/** Pretty-printed JSON for display only. Tool input is model output: it is text, never markup. */
export function formatToolInput(input: Record<string, unknown>): string {
  let text: string;
  try {
    text = JSON.stringify(input, null, 2) ?? "{}";
  } catch {
    return "(input could not be displayed)";
  }
  return text.length > MAX_INPUT_CHARS
    ? `${text.slice(0, MAX_INPUT_CHARS)}\n... (truncated)`
    : text;
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

const STATE_LABEL = { running: "Running", ok: "Done", failed: "Failed" } as const;
const STATE_ICON = { running: "…", ok: "✓", failed: "✕" } as const;
const STATE_CLS = {
  running: "text-blue-800 dark:text-blue-200",
  ok: "text-green-800 dark:text-green-200",
  failed: "text-red-800 dark:text-red-200",
} as const;

export interface ToolTraceProps {
  calls: readonly ToolCallView[];
}

/** Ordered tool-call timeline; renders live state and stored `RunDetail` calls alike. */
export function ToolTrace({ calls }: ToolTraceProps) {
  if (calls.length === 0) {
    return <p className="text-sm text-neutral-600 dark:text-neutral-400">No tool calls yet.</p>;
  }
  const shown = calls.slice(0, MAX_VISIBLE_CALLS);
  return (
    <div>
      <ol aria-label="Tool calls" className="space-y-2">
        {shown.map((c) => (
          <li key={c.seq} className="rounded border border-neutral-300 p-2 dark:border-neutral-700">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-xs text-neutral-600 dark:text-neutral-400">#{c.seq}</span>
              <span className="min-w-0 break-all font-mono text-sm font-medium">
                {c.tool.slice(0, MAX_TOOL_NAME_CHARS)}
              </span>
              <span className={`text-xs font-medium ${STATE_CLS[c.state]}`}>
                <span aria-hidden="true">{STATE_ICON[c.state]} </span>
                {STATE_LABEL[c.state]}
              </span>
              {c.durationMs !== undefined && (
                <span className="text-xs text-neutral-600 dark:text-neutral-400">
                  {formatDuration(c.durationMs)}
                </span>
              )}
              {c.truncated && (
                <span className="text-xs text-amber-800 dark:text-amber-200">output truncated</span>
              )}
            </div>
            <details className="mt-1">
              <summary className="cursor-pointer text-xs text-neutral-700 dark:text-neutral-300">
                Input
              </summary>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-neutral-100 p-2 text-xs dark:bg-neutral-900">
                {formatToolInput(c.input)}
              </pre>
            </details>
          </li>
        ))}
      </ol>
      {calls.length > shown.length && (
        <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400">
          Showing the first {shown.length} of {calls.length} tool calls.
        </p>
      )}
    </div>
  );
}
