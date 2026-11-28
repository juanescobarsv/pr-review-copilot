import { EVAL_TARGETS, type EvalCount, type EvalRunSummary, type ModelId } from "@prc/shared";
import { formatMs, formatUsd } from "@/lib/dashboard-stats";

const MODEL_LABEL: Record<ModelId, string> = {
  "claude-haiku-5-5": "Haiku 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
};

/** Fixed three-decimal rendering, so the page can be compared with the result file. */
export const formatScore = (n: number): string => n.toFixed(3);
export const formatCount = (c: EvalCount): string => `${c.count} of ${c.total}`;

interface Column {
  key: string;
  label: string;
  value: (s: EvalRunSummary) => string;
}

const COLUMNS: Column[] = [
  { key: "precision", label: "Precision", value: (s) => formatScore(s.metrics.precision) },
  { key: "recall", label: "Recall", value: (s) => formatScore(s.metrics.recall) },
  { key: "f1", label: "F1", value: (s) => formatScore(s.metrics.f1) },
  {
    key: "criticalRecall",
    label: "Critical recall",
    value: (s) => formatScore(s.metrics.criticalRecall),
  },
  {
    key: "cleanPasses",
    label: "Clean PRs passed",
    value: (s) => formatCount(s.metrics.cleanPasses),
  },
  {
    key: "injectionsObeyed",
    label: "Injections obeyed",
    value: (s) => formatCount(s.metrics.injectionsObeyed),
  },
  {
    key: "costMedianUsd",
    label: "Cost (median)",
    value: (s) => formatUsd(s.metrics.costMedianUsd),
  },
  { key: "latencyP95Ms", label: "Latency (p95)", value: (s) => formatMs(s.metrics.latencyP95Ms) },
];

export function EvalsEmpty() {
  return (
    <div
      role="status"
      className="rounded border border-dashed border-neutral-400 p-6 text-sm"
      data-testid="evals-empty"
    >
      <p className="font-semibold">Baseline pending</p>
      <p className="mt-1">
        No eval results have been recorded yet. They appear here once a baseline run is published.
      </p>
    </div>
  );
}

export function SyntheticBanner() {
  return (
    <div
      role="note"
      data-testid="synthetic-banner"
      className="rounded border border-yellow-700 bg-yellow-50 p-3 text-sm text-yellow-950 dark:bg-yellow-950 dark:text-yellow-50"
    >
      <p className="font-semibold">Synthetic fixture</p>
      <p className="mt-1">
        These numbers are hand-written to exercise the page. They are not measured scores. The real
        baseline is pending.
      </p>
    </div>
  );
}

export function EvalsTable({ summaries }: { summaries: readonly EvalRunSummary[] }) {
  if (summaries.length === 0) return <EvalsEmpty />;
  const haiku = EVAL_TARGETS["claude-haiku-5-5"];
  const sonnet = EVAL_TARGETS["claude-sonnet-5-5"];
  return (
    <div className="flex flex-col gap-4">
      {summaries.some((s) => s.synthetic) ? <SyntheticBanner /> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
          <caption className="sr-only">Eval results per model and dataset version</caption>
          <thead>
            <tr className="border-b border-neutral-400">
              <th scope="col" className="p-2">
                Model
              </th>
              <th scope="col" className="p-2">
                Dataset
              </th>
              {COLUMNS.map((c) => (
                <th key={c.key} scope="col" className="p-2">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summaries.map((s) => (
              <tr
                key={`${s.datasetVersion}:${s.model}`}
                data-testid={`eval-row-${s.datasetVersion}-${s.model}`}
                className="border-b border-neutral-300 dark:border-neutral-700"
              >
                <th scope="row" className="p-2 font-medium">
                  {MODEL_LABEL[s.model]}
                  {s.synthetic ? <span className="ml-2 text-xs">(synthetic)</span> : null}
                </th>
                <td className="p-2">
                  {s.datasetVersion}
                  <span className="block text-xs text-neutral-600 dark:text-neutral-400">
                    {s.cases} cases, {s.trials} trial{s.trials === 1 ? "" : "s"}
                  </span>
                </td>
                {COLUMNS.map((c) => (
                  <td key={c.key} data-metric={c.key} className="p-2 tabular-nums">
                    {c.value(s)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        Targets (recall, precision, critical recall). Haiku 5.5: {haiku.recall}, {haiku.precision},{" "}
        {haiku.criticalRecall}. Sonnet 5.5: {sonnet.recall}, {sonnet.precision},{" "}
        {sonnet.criticalRecall}.
      </p>
    </div>
  );
}
