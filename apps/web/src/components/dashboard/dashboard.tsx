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
import { BarChart, type BarDatum } from "./bar-chart";

const MODEL_LABEL: Record<ModelId, string> = {
  "claude-haiku-5-5": "Haiku 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
};
const MODELS = ModelId.options;
const SERIES = { "claude-haiku-5-5": "haiku", "claude-sonnet-5-5": "sonnet" } as const;

const SOURCE_LABEL = { seed: "Seed data", recorded: "Recorded", live: "Live" } as const;
const SOURCE_CLS = {
  seed: "border-violet-700 text-violet-900 dark:text-violet-200",
  recorded: "border-slate-500 text-slate-800 dark:text-slate-200",
  live: "border-emerald-700 text-emerald-900 dark:text-emerald-200",
} as const;
const STATUS_LABEL: Record<string, string> = {
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  capped: "Capped",
  timed_out: "Timed out",
  invalid_output: "Invalid output",
  cancelled: "Cancelled",
};
const KIND_NOTE: Partial<Record<RunKind, string>> = {
  refused: "No model call",
  orphaned: "Orphaned",
};

export function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-neutral-300 p-4 dark:border-neutral-700">
      <dt className="text-xs tracking-wide text-neutral-600 uppercase dark:text-neutral-400">
        {label}
      </dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      {note ? <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">{note}</p> : null}
    </div>
  );
}

export function BudgetTile({ budget }: { budget: BudgetStatus }) {
  const used = budget.spentUsd + budget.reservedUsd;
  const pct = budget.dailyBudgetUsd > 0 ? Math.min(100, (used / budget.dailyBudgetUsd) * 100) : 0;
  return (
    <section
      aria-labelledby="budget-h"
      className="rounded-lg border border-neutral-300 p-4 dark:border-neutral-700"
    >
      <h2 id="budget-h" className="text-sm font-medium">
        Today&apos;s budget (UTC)
      </h2>
      <p className="mt-1 text-2xl font-semibold tabular-nums" data-testid="budget-remaining">
        {formatUsd(budget.remainingUsd)} left
      </p>
      <div
        role="progressbar"
        aria-label="Daily budget used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        className="mt-2 h-2 w-full overflow-hidden rounded bg-neutral-200 dark:bg-neutral-800"
      >
        <div className="h-full bg-blue-700 dark:bg-blue-400" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400">
        {formatUsd(budget.spentUsd)} spent and {formatUsd(budget.reservedUsd)} reserved of{" "}
        {formatUsd(budget.dailyBudgetUsd)}. {budget.runs} of {budget.runLimit} runs used. Resets at{" "}
        {budget.resetAt.slice(0, 16).replace("T", " ")} UTC.
      </p>
    </section>
  );
}

function ModelFilter({ active }: { active: ModelId | null }) {
  const items: { href: string; label: string; on: boolean }[] = [
    { href: "/", label: "All models", on: active === null },
    ...MODELS.map((m) => ({ href: `/?model=${m}`, label: MODEL_LABEL[m], on: active === m })),
  ];
  return (
    <nav aria-label="Filter by model" className="flex flex-wrap gap-2 text-sm">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.on ? "true" : undefined}
          className={`rounded border px-3 py-1 ${
            i.on
              ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
              : "border-neutral-400 hover:underline"
          }`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

const HEAD = "border-b border-neutral-400 text-xs uppercase tracking-wide";

function RunsTable({ runs, now }: { runs: RunSummary[]; now: number }) {
  if (runs.length === 0) {
    return (
      <p className="rounded border border-dashed border-neutral-400 p-6 text-sm">
        No runs match this filter yet. Start one in the{" "}
        <Link href="/playground" className="underline">
          playground
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] border-collapse text-left text-sm">
        <caption className="sr-only">Review runs, newest first</caption>
        <thead>
          <tr className={HEAD}>
            {["Run", "Model", "Source", "Status", "Risk", "Tokens", "Cache", "Cost", "Latency"].map(
              (h) => (
                <th key={h} scope="col" className="px-2 py-2 font-medium">
                  {h}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const note = KIND_NOTE[classifyRun(r, now)];
            const tokens =
              r.usage.inputTokens +
              r.usage.outputTokens +
              r.usage.cacheReadTokens +
              r.usage.cacheWriteTokens;
            return (
              <tr
                key={r.id}
                data-testid="run-row"
                className="border-b border-neutral-200 dark:border-neutral-800"
              >
                <td className="px-2 py-2">
                  <Link href={`/runs/${r.id}`} className="underline">
                    {r.owner}/{r.repo}#{r.prNumber}
                  </Link>
                </td>
                <td className="px-2 py-2">{MODEL_LABEL[r.model]}</td>
                <td className="px-2 py-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-xs font-medium ${SOURCE_CLS[r.source]}`}
                  >
                    {SOURCE_LABEL[r.source]}
                  </span>
                </td>
                <td className="px-2 py-2">
                  {STATUS_LABEL[r.status] ?? r.status}
                  {note ? (
                    <span className="block text-xs text-neutral-600 dark:text-neutral-400">
                      {note}
                    </span>
                  ) : null}
                </td>
                <td className="px-2 py-2 tabular-nums">{r.riskScore ?? "n/a"}</td>
                <td className="px-2 py-2 tabular-nums">{tokens.toLocaleString("en-US")}</td>
                <td className="px-2 py-2 tabular-nums">
                  {tokens === 0 ? "n/a" : formatPercent(cacheReadShare(r.usage))}
                </td>
                <td className="px-2 py-2 tabular-nums">{formatUsd(r.costUsd)}</td>
                <td className="px-2 py-2 tabular-nums">{formatMs(r.latencyMs)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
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

export function Comparison({ runs, now }: { runs: RunSummary[]; now: number }) {
  const s = dashboardStats(runs, now);
  const ex = s.excluded;
  return (
    <section aria-labelledby="stats-h" className="flex flex-col gap-4">
      <h2 id="stats-h" className="text-lg font-semibold">
        Latency and cost
      </h2>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Latency p50" value={formatMs(s.overall.latencyP50Ms)} />
        <Tile label="Latency p95" value={formatMs(s.overall.latencyP95Ms)} />
        <Tile label="Cost per review (median)" value={formatUsd(s.overall.costMedianUsd)} />
        <Tile label="Cache-read share" value={formatPercent(s.overall.cacheShare)} />
      </dl>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        Based on {s.overall.runs} finished runs that called the model (seed data included, labelled
        in the table). Left out: {ex.recorded} recorded, {ex.noModelCall} refused or failed before a
        model call (for example budget exceeded), {ex.unfinished} running, orphaned or cancelled.
      </p>
      <div className="grid gap-6 md:grid-cols-2">
        <BarChart
          title="Latency by model"
          data={chartData(s.byModel, (g) => [g.latencyP50Ms, g.latencyP95Ms], formatMs)}
        />
        <BarChart
          title="Cost per review by model"
          data={chartData(s.byModel, (g) => [g.costMedianUsd, g.costP95Usd], formatUsd)}
        />
      </div>
      <table className="w-full text-left text-sm">
        <caption className="mb-1 text-left text-sm font-medium">Haiku versus Sonnet</caption>
        <thead>
          <tr className={HEAD}>
            {[
              "Model",
              "Runs",
              "Latency p50",
              "Latency p95",
              "Cost median",
              "Cost p95",
              "Cache",
            ].map((h) => (
              <th key={h} scope="col" className="px-2 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {MODELS.map((m) => {
            const g = s.byModel[m];
            return (
              <tr key={m} className="border-b border-neutral-200 dark:border-neutral-800">
                <th scope="row" className="px-2 py-2 font-medium">
                  {MODEL_LABEL[m]}
                </th>
                <td className="px-2 py-2 tabular-nums">{g.runs}</td>
                <td className="px-2 py-2 tabular-nums">{formatMs(g.latencyP50Ms)}</td>
                <td className="px-2 py-2 tabular-nums">{formatMs(g.latencyP95Ms)}</td>
                <td className="px-2 py-2 tabular-nums">{formatUsd(g.costMedianUsd)}</td>
                <td className="px-2 py-2 tabular-nums">{formatUsd(g.costP95Usd)}</td>
                <td className="px-2 py-2 tabular-nums">{formatPercent(g.cacheShare)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/** Runs section: filter links plus table. `filter` narrows the table only, never the statistics. */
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
    <section aria-labelledby="runs-h" className="flex flex-col gap-3">
      <h2 id="runs-h" className="text-lg font-semibold">
        Runs
      </h2>
      <ModelFilter active={filter} />
      <RunsTable runs={shown} now={now} />
    </section>
  );
}

export function SectionError({ what }: { what: string }) {
  return (
    <p role="alert" className="rounded border border-red-700 p-4 text-sm">
      {what} could not be loaded. Try again in a moment.
    </p>
  );
}

export function Skeleton({ label, height = "h-32" }: { label: string; height?: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className={`${height} animate-pulse rounded-lg bg-neutral-200 dark:bg-neutral-800`}
    />
  );
}
