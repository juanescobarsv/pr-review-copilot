import { cacheReadShare, type ModelId, type RunDetail } from "@prc/shared";
import { formatCost } from "@/components/run";
import { formatMs, formatPercent } from "@/lib/dashboard-stats";

const MODEL_LABEL: Record<ModelId, string> = {
  "claude-haiku-5-5": "Haiku 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
};
const SOURCE_LABEL = { seed: "Seed data", recorded: "Recorded", live: "Live" } as const;
const KEY_LABEL = { server: "Server key", byo: "Own key" } as const;
const STATUS_LABEL: Record<string, string> = {
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  capped: "Capped",
  timed_out: "Timed out",
  invalid_output: "Invalid output",
  cancelled: "Cancelled",
};

const nf = new Intl.NumberFormat("en-US");

/** Fixed text for every `keySource` value; falls back for values added later. */
const keyLabel = (k: string): string =>
  Object.hasOwn(KEY_LABEL, k) ? KEY_LABEL[k as keyof typeof KEY_LABEL] : "Unknown";

export function RunHeader({ run }: { run: RunDetail }) {
  const u = run.usage;
  const items: [string, string][] = [
    ["Model", MODEL_LABEL[run.model]],
    ["Status", STATUS_LABEL[run.status] ?? "Unknown"],
    ["Source", SOURCE_LABEL[run.source]],
    ["Key source", keyLabel(run.keySource)],
    ["Risk", run.riskScore === null ? "n/a" : `${run.riskScore} / 100`],
    ["Input tokens", nf.format(u.inputTokens)],
    ["Output tokens", nf.format(u.outputTokens)],
    ["Cache read", `${nf.format(u.cacheReadTokens)} (${formatPercent(cacheReadShare(u))})`],
    ["Cost", formatCost(run.costUsd)],
    ["Latency", formatMs(run.latencyMs)],
  ];
  return (
    <header className="flex flex-col gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {run.owner}/{run.repo} #{run.prNumber}
        </h1>
        <p className="mt-1 break-all font-mono text-xs text-neutral-600 dark:text-neutral-400">
          {run.prUrl}
        </p>
      </div>
      <dl aria-label="Run statistics" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {items.map(([k, v]) => (
          <div
            key={k}
            className="min-w-0 rounded border border-neutral-300 p-2 dark:border-neutral-700"
          >
            <dt className="text-xs text-neutral-600 dark:text-neutral-400">{k}</dt>
            <dd className="break-words text-sm font-medium tabular-nums" data-stat={k}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
    </header>
  );
}
