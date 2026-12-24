import { DataTable, type Column } from "@/components/ui/data-table";
import { Panel } from "@/components/ui/panel";

export interface HeldOutRow {
  model: string;
  /** Offline post-filter on the stored reviews. The bars were chosen on the dev set. */
  filter: string;
  precision: string;
  recall: string;
  f1: string;
  criticalRecall: string;
  clean: string;
}

/**
 * Held-out results (dataset v2, prompt `review-v4`, 2026-11-30), copied from docs/eval-stats.md.
 * A test fails when a row differs from that generated file.
 */
export const HELD_OUT_ROWS: readonly HeldOutRow[] = [
  {
    model: "Haiku 5.5",
    filter: "no filter",
    precision: "49.3% [38.0%, 60.7%]",
    recall: "94.7% [82.7%, 98.5%]",
    f1: "64.8% [56.5%, 73.4%]",
    criticalRecall: "90.0% [59.6%, 98.2%]",
    clean: "4/6",
  },
  {
    model: "Haiku 5.5",
    filter: "confidence >= 70",
    precision: "70.5% [55.8%, 81.8%]",
    recall: "84.2% [69.6%, 92.6%]",
    f1: "76.7% [67.5%, 85.4%]",
    criticalRecall: "80.0% [49.0%, 94.3%]",
    clean: "5/6",
  },
  {
    model: "Sonnet 5.5",
    filter: "no filter",
    precision: "53.7% [41.9%, 65.1%]",
    recall: "97.4% [86.5%, 99.5%]",
    f1: "69.2% [63.3%, 76.0%]",
    criticalRecall: "90.0% [59.6%, 98.2%]",
    clean: "5/6",
  },
  {
    model: "Sonnet 5.5",
    filter: "confidence >= 80",
    precision: "76.7% [62.3%, 86.8%]",
    recall: "89.5% [75.9%, 95.8%]",
    f1: "82.6% [75.3%, 89.6%]",
    criticalRecall: "90.0% [59.6%, 98.2%]",
    clean: "6/6",
  },
];

const mono = (text: string) => <span className="font-mono whitespace-nowrap">{text}</span>;

const COLUMNS: Column<HeldOutRow>[] = [
  { key: "model", header: "Model", rowHeader: true, cell: (r) => r.model },
  { key: "filter", header: "Filter", cell: (r) => mono(r.filter) },
  { key: "precision", header: "Precision", cell: (r) => mono(r.precision) },
  { key: "recall", header: "Recall", cell: (r) => mono(r.recall) },
  { key: "f1", header: "F1", cell: (r) => mono(r.f1) },
  { key: "criticalRecall", header: "Critical recall", cell: (r) => mono(r.criticalRecall) },
  { key: "clean", header: "Clean passed", numeric: true, cell: (r) => r.clean },
];

/** The held-out table, with what the numbers do and do not measure. Static: no database read. */
export function HeldOutPanel() {
  return (
    <Panel title="Held-out test set" meta="v2 · 42 cases · 1 trial · 2026-11-30" flush>
      <DataTable
        caption="Held-out results with 95% intervals"
        columns={COLUMNS}
        rows={HELD_OUT_ROWS}
        rowKey={(r) => `${r.model} ${r.filter}`}
        minWidth="60rem"
        dense
      />
      <div className="flex flex-col gap-2 border-t border-line p-3 text-xs text-fg-2">
        <p className="max-w-4xl">
          Prompt review-v4 on pull requests never used for tuning, with 95% intervals. The labels
          were written and audited by Claude agents, not by a human.
        </p>
        <p className="max-w-4xl">
          What is measured: one Claude call per pull request with the diff supplied up front, not
          the multi-turn agent and its MCP tools. The confidence filter is applied offline to the
          stored reviews; the review engines do not apply it, so compare them with the unfiltered
          rows.
        </p>
      </div>
    </Panel>
  );
}
