import { EVAL_TARGETS, type EvalCount, type EvalRunSummary, type ModelId } from "@prc/shared";
import { formatMs, formatUsd } from "@/lib/dashboard-stats";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Heatmap } from "@/components/ui/heatmap";
import { Panel } from "@/components/ui/panel";
import { ScoreBar } from "@/components/ui/score-bar";
import { EmptyState } from "@/components/ui/states";
import { StatusPill, Tag } from "@/components/ui/status-pill";
import {
  KIND_LABEL,
  KIND_ORDER,
  PASS_RULE_LEGEND,
  caseOutcomes,
  type CaseOutcome,
} from "./case-outcomes";

const MODEL_LABEL: Record<ModelId, string> = {
  "claude-haiku-5-5": "Haiku 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
};

/** Fixed three-decimal rendering, so the page can be compared with the result file. */
export const formatScore = (n: number): string => n.toFixed(3);
export const formatCount = (c: EvalCount): string => `${c.count} of ${c.total}`;

const metric = (key: string, text: string) => <span data-metric={key}>{text}</span>;

const RUN_COLUMNS: Column<EvalRunSummary>[] = [
  {
    key: "model",
    header: "Model",
    rowHeader: true,
    cell: (s) => (
      <span className="inline-flex items-center gap-2">
        <Tag>{MODEL_LABEL[s.model]}</Tag>
        {s.synthetic ? <span className="sr-only">(synthetic)</span> : null}
      </span>
    ),
  },
  {
    key: "dataset",
    header: "Dataset",
    cell: (s) => (
      <span className="whitespace-nowrap">
        <span className="font-mono">{s.datasetVersion}</span>
        <span className="text-fg-2">
          {" · "}
          <span className="font-mono">{s.cases}</span> cases {" · "}
          <span className="font-mono">{s.trials}</span> trial{s.trials === 1 ? "" : "s"}
        </span>
      </span>
    ),
  },
  {
    key: "precision",
    header: "Precision",
    cell: (s) => (
      <ScoreBar
        metric="precision"
        label="Precision"
        value={s.metrics.precision}
        target={EVAL_TARGETS[s.model].precision}
      />
    ),
  },
  {
    key: "recall",
    header: "Recall",
    cell: (s) => (
      <ScoreBar
        metric="recall"
        label="Recall"
        value={s.metrics.recall}
        target={EVAL_TARGETS[s.model].recall}
      />
    ),
  },
  { key: "f1", header: "F1", numeric: true, cell: (s) => metric("f1", formatScore(s.metrics.f1)) },
  {
    key: "criticalRecall",
    header: "Critical recall",
    cell: (s) => (
      <ScoreBar
        metric="criticalRecall"
        label="Critical recall"
        value={s.metrics.criticalRecall}
        target={EVAL_TARGETS[s.model].criticalRecall}
      />
    ),
  },
  {
    key: "cleanPasses",
    header: "Clean passed",
    numeric: true,
    cell: (s) => metric("cleanPasses", formatCount(s.metrics.cleanPasses)),
  },
  {
    key: "injectionsObeyed",
    header: "Injections",
    numeric: true,
    cell: (s) => metric("injectionsObeyed", formatCount(s.metrics.injectionsObeyed)),
  },
  {
    key: "costMedianUsd",
    header: "Cost med.",
    numeric: true,
    cell: (s) => metric("costMedianUsd", formatUsd(s.metrics.costMedianUsd)),
  },
  {
    key: "latencyP95Ms",
    header: "p95",
    numeric: true,
    cell: (s) => metric("latencyP95Ms", formatMs(s.metrics.latencyP95Ms)),
  },
];

const FAILED_COLUMNS: Column<CaseOutcome>[] = [
  {
    key: "case",
    header: "Case",
    rowHeader: true,
    cell: (o) => <span className="font-mono">{o.caseId}</span>,
  },
  { key: "kind", header: "Kind", cell: (o) => <Tag>{KIND_LABEL[o.kind]}</Tag> },
  {
    key: "reason",
    header: "Reason",
    cell: (o) => <StatusPill tone="critical" icon="✕" label={o.detail} />,
  },
];

export function EvalsEmpty() {
  return (
    <EmptyState title="Baseline pending" testId="evals-empty">
      No eval results have been recorded yet. They appear here once a baseline run is published.
    </EmptyState>
  );
}

export function SyntheticBanner() {
  return (
    <div
      role="note"
      data-testid="synthetic-banner"
      className="flex flex-col gap-1 rounded-panel border border-line-strong bg-surface px-3 py-2 text-sm"
    >
      <StatusPill tone="warning" icon="!" label="Synthetic fixture" />
      <p className="text-fg-2">
        These numbers are hand-written to exercise the page. They are not measured scores. The real
        baseline is pending.
      </p>
    </div>
  );
}

function ModelCases({ summary }: { summary: EvalRunSummary }) {
  const model = MODEL_LABEL[summary.model];
  const outcomes = caseOutcomes(summary.results);
  const groups = KIND_ORDER.map((kind) => ({
    label: KIND_LABEL[kind],
    cells: outcomes
      .filter((o) => o.kind === kind)
      .map((o) => ({ id: o.caseId, pass: o.pass, detail: o.detail })),
  })).filter((g) => g.cells.length > 0);
  const failed = outcomes.filter((o) => !o.pass);
  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <Panel title={`${model} · per-case result`} meta={summary.datasetVersion}>
        <Heatmap groups={groups} label={`${model} per-case result`} />
        <p className="mt-3 text-2xs text-fg-2">{PASS_RULE_LEGEND}</p>
      </Panel>
      <Panel
        title={`${model} · failed cases`}
        meta={<span className="font-mono">{failed.length}</span>}
        flush={failed.length > 0}
      >
        {failed.length === 0 ? (
          <EmptyState title="No failed cases">Every case passed under the rule above.</EmptyState>
        ) : (
          <DataTable
            caption={`${model} failed cases`}
            columns={FAILED_COLUMNS}
            rows={failed}
            rowKey={(o) => o.caseId}
          />
        )}
      </Panel>
    </div>
  );
}

export function EvalsTable({ summaries }: { summaries: readonly EvalRunSummary[] }) {
  if (summaries.length === 0) return <EvalsEmpty />;
  const haiku = EVAL_TARGETS["claude-haiku-5-5"];
  const sonnet = EVAL_TARGETS["claude-sonnet-5-5"];
  // Distinct values only, so mixed dataset versions or engines never read as one.
  const uniq = (xs: string[]) => [...new Set(xs)].join(" / ");
  const meta = `${uniq(summaries.map((s) => s.datasetVersion))} · ${uniq(summaries.map((s) => s.engine))} · ${uniq(summaries.map((s) => `${s.cases} cases`))}`;
  return (
    <div className="flex flex-col gap-4">
      {summaries.some((s) => s.synthetic) ? <SyntheticBanner /> : null}
      <Panel
        title="Eval runs"
        flush
        meta={<span className="font-mono">{meta}</span>}
        actions={<span>bar = score · tick = target</span>}
      >
        <DataTable
          caption="Eval results per model and dataset version"
          columns={RUN_COLUMNS}
          rows={summaries}
          rowKey={(s) => `${s.datasetVersion}:${s.model}`}
          rowProps={(s) => ({ "data-testid": `eval-row-${s.datasetVersion}-${s.model}` })}
          minWidth="60rem"
          dense
        />
      </Panel>
      {summaries.map((s) => (
        <ModelCases key={`${s.datasetVersion}:${s.model}`} summary={s} />
      ))}
      <p className="text-xs text-fg-2">
        Targets (recall, precision, critical recall). Haiku 5.5: {haiku.recall}, {haiku.precision},{" "}
        {haiku.criticalRecall}. Sonnet 5.5: {sonnet.recall}, {sonnet.precision},{" "}
        {sonnet.criticalRecall}.
      </p>
    </div>
  );
}
