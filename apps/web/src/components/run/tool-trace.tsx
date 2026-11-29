import type { ToolCallView } from "@/lib/run-stream";
import { StatusPill } from "@/components/ui/status-pill";
import { ToolCallWaterfall, formatDuration } from "@/components/ui/tool-call-waterfall";

const MAX_INPUT_CHARS = 1000;
const MAX_TOOL_NAME_CHARS = 100;
const MAX_VISIBLE_CALLS = 200;

export { formatDuration };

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

export interface ToolTraceProps {
  calls: readonly ToolCallView[];
}

/** Ordered tool-call waterfall; renders live state and stored `RunDetail` calls alike. */
export function ToolTrace({ calls }: ToolTraceProps) {
  if (calls.length === 0) {
    return <p className="text-sm text-fg-2">No tool calls yet.</p>;
  }
  const shown = calls.slice(0, MAX_VISIBLE_CALLS);
  return (
    <div>
      <ToolCallWaterfall
        calls={shown}
        maxNameChars={MAX_TOOL_NAME_CHARS}
        renderDetail={(c) => (
          <>
            {c.truncated && (
              <p className="mt-1">
                <StatusPill tone="warning" icon="▲" label="output truncated" />
              </p>
            )}
            <details className="mt-1">
              <summary className="min-h-6 cursor-pointer text-xs text-fg-2">Input</summary>
              <pre className="mt-1 max-h-48 overflow-auto rounded-code bg-raised p-2 font-mono text-xs break-words whitespace-pre-wrap">
                {formatToolInput(c.input)}
              </pre>
            </details>
          </>
        )}
      />
      {calls.length > shown.length && (
        <p className="mt-2 px-3 pb-2 text-xs text-fg-2">
          Showing the first {shown.length} of {calls.length} tool calls.
        </p>
      )}
    </div>
  );
}
