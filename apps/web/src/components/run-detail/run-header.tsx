import { cacheReadShare, type ModelId, type RunDetail } from "@prc/shared";
import { formatCost } from "@/components/run";
import { PageHeader } from "@/components/ui/page-header";
import { Stat, StatGroup } from "@/components/ui/stat";
import { StatusPill, Tag, type Tone } from "@/components/ui/status-pill";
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
const STATUS_PILL: Record<string, { tone: Tone; icon: string }> = {
  running: { tone: "accent", icon: "●" },
  succeeded: { tone: "good", icon: "✓" },
  failed: { tone: "critical", icon: "✕" },
  capped: { tone: "warning", icon: "▲" },
  timed_out: { tone: "warning", icon: "▲" },
  invalid_output: { tone: "serious", icon: "◆" },
  cancelled: { tone: "neutral", icon: "○" },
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
  const pill = STATUS_PILL[run.status] ?? { tone: "neutral" as Tone, icon: "○" };
  return (
    <>
      <PageHeader
        mono
        title={`${run.owner}/${run.repo} #${run.prNumber}`}
        meta={<span className="font-mono text-xs break-all text-fg-2">{run.prUrl}</span>}
        badge={
          <span className="flex items-center gap-2">
            <Tag>{MODEL_LABEL[run.model]}</Tag>
            <StatusPill
              boxed
              tone={pill.tone}
              icon={pill.icon}
              label={STATUS_LABEL[run.status] ?? "Unknown"}
            />
          </span>
        }
      />
      <StatGroup label="Run statistics" columns={5}>
        {items.map(([k, v]) => (
          <Stat key={k} label={k} value={v} dataStat={k} />
        ))}
      </StatGroup>
    </>
  );
}
