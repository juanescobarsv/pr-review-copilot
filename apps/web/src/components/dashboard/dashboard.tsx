import type { ReactNode } from "react";
import Link from "next/link";
import { cacheReadShare, ModelId, type BudgetStatus, type RunSummary } from "@prc/shared";
import {
  classifyRun,
  dashboardStats,
  formatMs,
  formatPercent,
  formatUsd,
  type GroupStats,
  type RunKind,
} from "@/lib/dashboard-stats";
import { SOURCE_LABEL } from "@/lib/run-labels";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";
import { RiskMeter } from "@/components/ui/risk-meter";
import { Skeleton as UiSkeleton } from "@/components/ui/skeleton";
import { Stat, StatGroup } from "@/components/ui/stat";
import { StatusPill, Tag, type Tone } from "@/components/ui/status-pill";
import { buttonClass, EmptyState, ErrorState } from "@/components/ui/states";
import { BarChart, type BarDatum } from "./bar-chart";

const MODEL_LABEL: Record<ModelId, string> = {
  "claude-haiku-5-5": "Haiku 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
};
const MODELS = ModelId.options;
const SERIES = { "claude-haiku-5-5": "haiku", "claude-sonnet-5-5": "sonnet" } as const;

const STATUS: Record<string, { tone: Tone; icon: string; label: string }> = {
  running: { tone: "accent", icon: "…", label: "Running" },
  succeeded: { tone: "good", icon: "✓", label: "Succeeded" },
  failed: { tone: "critical", icon: "✕", label: "Failed" },
  capped: { tone: "warning", icon: "⏱", label: "Capped" },
  timed_out: { tone: "warning", icon: "⏱", label: "Timed out" },
  invalid_output: { tone: "serious", icon: "!", label: "Invalid output" },
  cancelled: { tone: "neutral", icon: "–", label: "Cancelled" },
};
const KIND_NOTE: Partial<Record<RunKind, string>> = {
  refused: "No model call",
  orphaned: "Orphaned",
};

export function BudgetTile({ budget }: { budget: BudgetStatus }) {
  const used = budget.spentUsd + budget.reservedUsd;
  const pct = budget.dailyBudgetUsd > 0 ? Math.min(100, (used / budget.dailyBudgetUsd) * 100) : 0;
  const rows: [string, ReactNode][] = [
    [
      "Remaining",
      <span key="r" data-testid="budget-remaining">
        {formatUsd(budget.remainingUsd)}
      </span>,
    ],
    ["Runs used", `${budget.runs} / ${budget.runLimit}`],
    ["Reserved (in flight)", formatUsd(budget.reservedUsd)],
    ["Resets", `${budget.resetAt.slice(0, 16).replace("T", " ")} UTC`],
  ];
  return (
    <Panel title="Daily budget" meta="UTC" className="lg:col-span-2" testId="budget-panel">
      <p className="font-mono text-budget font-medium tabular-nums text-fg">
        {formatUsd(budget.spentUsd)}{" "}
        <span className="text-sm text-fg-2">/ {formatUsd(budget.dailyBudgetUsd)} cap</span>
      </p>
      <div
        role="progressbar"
        aria-label="Daily budget used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-track"
      >
        <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <dl className="mt-3 flex flex-col gap-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3">
            <dt className="text-fg-2">{k}</dt>
            <dd className="font-mono tabular-nums text-fg">{v}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function ModelFilter({ active }: { active: ModelId | null }) {
  const items: { href: string; label: string; on: boolean }[] = [
    { href: "/", label: "All models", on: active === null },
    ...MODELS.map((m) => ({ href: `/?model=${m}`, label: MODEL_LABEL[m], on: active === m })),
  ];
  return (
    <nav
      aria-label="Filter by model"
      className="flex flex-wrap gap-px overflow-hidden rounded-control border border-line bg-line text-xs"
    >
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.on ? "true" : undefined}
          className={`inline-flex min-h-11 items-center px-3 md:min-h-7 ${
            i.on ? "bg-raised font-medium text-fg" : "bg-surface text-fg-2 hover:text-fg"
          }`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

const tokensOf = (r: RunSummary): number =>
  r.usage.inputTokens + r.usage.outputTokens + r.usage.cacheReadTokens + r.usage.cacheWriteTokens;

function runColumns(now: number): Column<RunSummary>[] {
  return [
    {
      key: "run",
      header: "Run",
      cell: (r) => (
        <Link
          href={`/runs/${r.id}`}
          className="font-mono whitespace-nowrap text-fg underline underline-offset-2"
        >
          {r.owner}/{r.repo}#{r.prNumber}
        </Link>
      ),
    },
    { key: "model", header: "Model", cell: (r) => <Tag>{MODEL_LABEL[r.model]}</Tag> },
    { key: "source", header: "Source", cell: (r) => <Tag>{SOURCE_LABEL[r.source]}</Tag> },
    {
      key: "status",
      header: "Status",
      cell: (r) => {
        const st = STATUS[r.status] ?? { tone: "neutral" as const, icon: "•", label: r.status };
        const note = KIND_NOTE[classifyRun(r, now)];
        return (
          <span className="flex flex-col">
            <StatusPill tone={st.tone} icon={st.icon} label={st.label} />
            {note ? <span className="text-2xs text-fg-3">{note}</span> : null}
          </span>
        );
      },
    },
    { key: "risk", header: "Risk", cell: (r) => <RiskMeter score={r.riskScore} /> },
    {
      key: "tokens",
      header: "Tokens",
      numeric: true,
      cell: (r) => tokensOf(r).toLocaleString("en-US"),
    },
    {
      key: "cache",
      header: "Cache",
      numeric: true,
      cell: (r) => (tokensOf(r) === 0 ? "n/a" : formatPercent(cacheReadShare(r.usage))),
    },
    { key: "cost", header: "Cost", numeric: true, cell: (r) => formatUsd(r.costUsd) },
    { key: "latency", header: "Latency", numeric: true, cell: (r) => formatMs(r.latencyMs) },
  ];
}

function chartData(
  byModel: Record<ModelId, GroupStats>,
  pick: (g: GroupStats) => [number | null, number | null],
  fmt: (n: number | null) => string,
): BarDatum[] {
  return MODELS.flatMap((m) => {
    const [a, b] = pick(byModel[m]);
    return [
      { label: `${MODEL_LABEL[m]} p50`, value: a, text: fmt(a), series: SERIES[m] },
      { label: `${MODEL_LABEL[m]} p95`, value: b, text: fmt(b), series: SERIES[m] },
    ];
  });
}

/** Says so wherever the statistics come from invented seed runs instead of model calls. */
const statRunsLabel = (runs: number, seed: number): string =>
  seed === 0
    ? `${runs} finished runs`
    : seed === runs
      ? `${runs} synthetic seed runs`
      : `${runs} finished runs, ${seed} synthetic`;

/** The two bar charts, in the "Latency and cost" panel next to the budget. */
export function LatencyCostPanel({ runs, now }: { runs: RunSummary[]; now: number }) {
  const s = dashboardStats(runs, now);
  return (
    <Panel
      title="Latency and cost"
      meta={statRunsLabel(s.overall.runs, s.seedRuns)}
      className="lg:col-span-3"
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <BarChart
          title="Latency by model"
          data={chartData(s.byModel, (g) => [g.latencyP50Ms, g.latencyP95Ms], formatMs)}
        />
        <BarChart
          title="Cost per review by model"
          data={chartData(s.byModel, (g) => [g.costMedianUsd, g.costP95Usd], formatUsd)}
        />
      </div>
    </Panel>
  );
}

type CompareRow = [ModelId, GroupStats];
const COMPARE_COLUMNS: Column<CompareRow>[] = [
  { key: "model", header: "Model", rowHeader: true, cell: ([m]) => MODEL_LABEL[m] },
  { key: "runs", header: "Runs", numeric: true, cell: ([, g]) => String(g.runs) },
  { key: "p50", header: "Latency p50", numeric: true, cell: ([, g]) => formatMs(g.latencyP50Ms) },
  { key: "p95", header: "Latency p95", numeric: true, cell: ([, g]) => formatMs(g.latencyP95Ms) },
  { key: "cm", header: "Cost median", numeric: true, cell: ([, g]) => formatUsd(g.costMedianUsd) },
  { key: "c95", header: "Cost p95", numeric: true, cell: ([, g]) => formatUsd(g.costP95Usd) },
  { key: "cache", header: "Cache", numeric: true, cell: ([, g]) => formatPercent(g.cacheShare) },
];

export function Comparison({ runs, now }: { runs: RunSummary[]; now: number }) {
  const s = dashboardStats(runs, now);
  const ex = s.excluded;
  return (
    <div className="flex flex-col gap-4">
      <StatGroup label="Latency and cost statistics">
        <Stat label="Latency p50" value={formatMs(s.overall.latencyP50Ms)} />
        <Stat label="Latency p95" value={formatMs(s.overall.latencyP95Ms)} />
        <Stat label="Cost per review (median)" value={formatUsd(s.overall.costMedianUsd)} />
        <Stat label="Cache-read share" value={formatPercent(s.overall.cacheShare)} />
      </StatGroup>
      <p className="text-xs text-fg-2">
        {s.seedRuns > 0 && (
          <>
            <strong className="font-medium text-fg">
              {s.seedRuns} of the {s.overall.runs} runs counted here are synthetic seed data
            </strong>
            : their latency and cost are invented, not measured. Measured values are on the{" "}
            <Link href="/evals" className="underline underline-offset-2">
              Evals page
            </Link>
            .{" "}
          </>
        )}
        Left out: {ex.recorded} synthetic sample replays, {ex.noModelCall} refused or failed before
        a model call (for example budget exceeded), {ex.unfinished} running, orphaned or cancelled.
      </p>
      <Panel title="Haiku versus Sonnet" flush>
        <DataTable
          caption="Haiku versus Sonnet"
          columns={COMPARE_COLUMNS}
          rows={MODELS.map((m): CompareRow => [m, s.byModel[m]])}
          rowKey={([m]) => m}
          minWidth="560px"
        />
      </Panel>
    </div>
  );
}

/** Runs panel: filter links plus table. `filter` narrows the table only, never the statistics. */
export function RunsSection({
  runs,
  filter,
  now,
}: {
  runs: RunSummary[];
  filter: ModelId | null;
  now: number;
}) {
  const shown = filter ? runs.filter((r) => r.model === filter) : runs;
  return (
    <Panel
      title="Recent runs"
      meta={`${shown.length} of ${runs.length}`}
      actions={<ModelFilter active={filter} />}
      flush
    >
      {shown.length === 0 ? (
        <div className="p-3">
          <EmptyState
            title="No runs match this filter yet"
            action={
              <Link href="/playground" className={buttonClass("secondary")}>
                Open the playground
              </Link>
            }
          >
            Start one in the playground.
          </EmptyState>
        </div>
      ) : (
        <DataTable
          caption="Review runs, newest first"
          columns={runColumns(now)}
          rows={shown}
          rowKey={(r) => r.id}
          rowProps={() => ({ "data-testid": "run-row" })}
          minWidth="900px"
        />
      )}
    </Panel>
  );
}

export function NoRuns() {
  return (
    <EmptyState
      title="No runs yet"
      action={
        <Link href="/playground" className={buttonClass("primary")}>
          Open the playground
        </Link>
      }
    >
      Review a pull request in the playground and it will show up here.
    </EmptyState>
  );
}

export function SectionError({ what }: { what: string }) {
  return <ErrorState title={`${what} could not be loaded.`}>Try again in a moment.</ErrorState>;
}

export function Skeleton({ label, height = "h-32" }: { label: string; height?: string }) {
  return <UiSkeleton label={label} className={height} />;
}
