import type { ReactNode } from "react";

export interface WaterfallCall {
  seq: number;
  turn: number;
  tool: string;
  state: "running" | "ok" | "failed";
  durationMs?: number;
}

export interface WaterfallRow<T extends WaterfallCall> {
  call: T;
  startMs: number;
  durationMs: number;
}

/**
 * Lays calls out on a time axis from durations alone (events carry no timestamps): calls in the same
 * model turn start together, and each turn starts when the previous turn's slowest call ended. A
 * running call without a duration gets the minimum visible width.
 */
export function layoutWaterfall<T extends WaterfallCall>(
  calls: readonly T[],
): { rows: WaterfallRow<T>[]; totalMs: number } {
  const rows: WaterfallRow<T>[] = [];
  let turnStart = 0;
  let turnEnd = 0;
  let turn: number | null = null;
  for (const call of calls) {
    if (call.turn !== turn) {
      turnStart = turnEnd;
      turn = call.turn;
    }
    const durationMs = Math.max(0, call.durationMs ?? 0);
    rows.push({ call, startMs: turnStart, durationMs });
    turnEnd = Math.max(turnEnd, turnStart + durationMs);
  }
  return { rows, totalMs: turnEnd };
}

const STATE = {
  running: { icon: "…", label: "Running", cls: "text-accent" },
  ok: { icon: "✓", label: "Done", cls: "text-fg-2" },
  failed: { icon: "✕", label: "Failed", cls: "text-critical-fg" },
} as const;

export const formatDuration = (ms: number): string =>
  ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

/**
 * Tool-call waterfall for agent traces: sequence, tool name (mono), a bar on the shared time axis,
 * duration and state as icon plus label. `renderDetail` adds per-call content (for example the input).
 */
export function ToolCallWaterfall<T extends WaterfallCall>({
  calls,
  renderDetail,
  maxNameChars = 100,
}: {
  calls: readonly T[];
  renderDetail?: (call: T) => ReactNode;
  maxNameChars?: number;
}) {
  const { rows, totalMs } = layoutWaterfall(calls);
  const scale = totalMs > 0 ? 100 / totalMs : 0;
  return (
    <ol aria-label="Tool calls" className="divide-y divide-line">
      {rows.map(({ call, startMs, durationMs }) => {
        const st = STATE[call.state];
        const left = startMs * scale;
        const width = Math.max(1.5, durationMs * scale);
        return (
          <li key={call.seq} className="px-3 py-1.5">
            <div className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[1.5rem_minmax(8rem,14rem)_minmax(0,1fr)_auto]">
              <span className="font-mono text-xs text-fg-3">{call.seq}</span>
              <span
                className="min-w-0 truncate font-mono text-sm"
                title={call.tool.slice(0, maxNameChars)}
              >
                {call.tool.slice(0, maxNameChars)}
              </span>
              <span
                aria-hidden="true"
                className="relative col-span-3 col-start-1 h-1.5 rounded-full bg-raised sm:col-span-1 sm:col-start-auto"
              >
                <span
                  data-testid="waterfall-bar"
                  className={`absolute inset-y-0 rounded-full ${call.state === "failed" ? "bg-critical" : "bg-accent"} ${call.state === "running" ? "animate-pulse" : ""}`}
                  style={{
                    left: `${Math.min(left, 98.5)}%`,
                    width: `${Math.min(width, 100 - Math.min(left, 98.5))}%`,
                  }}
                />
              </span>
              <span className="col-start-3 row-start-1 flex items-center justify-end gap-3 text-xs whitespace-nowrap sm:col-start-4 sm:row-start-auto">
                {call.durationMs !== undefined ? (
                  <span className="font-mono text-fg-2 tabular-nums">
                    {formatDuration(call.durationMs)}
                  </span>
                ) : null}
                <span className={st.cls}>
                  <span aria-hidden="true">{st.icon} </span>
                  {st.label}
                </span>
              </span>
            </div>
            {renderDetail ? renderDetail(call) : null}
          </li>
        );
      })}
    </ol>
  );
}
