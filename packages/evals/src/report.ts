import { randomBytes } from "node:crypto";
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  EVAL_GLOBAL_TARGETS,
  EVAL_TARGETS,
  EvalRunSummary,
  type EvalCount,
  type ModelId,
} from "@prc/shared";

/**
 * `<outDir>/<model>.json` for a complete full-dataset run. A smoke run adds `.smoke` and a run that
 * did not finish adds `.partial`, so neither can replace the canonical full-suite file.
 */
export function resultsFile(
  outDir: string,
  model: ModelId,
  options: { smoke?: boolean; partial?: boolean } = {},
): string {
  const suffix = `${options.smoke ? ".smoke" : ""}${options.partial ? ".partial" : ""}`;
  return join(outDir, `${model}${suffix}.json`);
}

async function isSymlink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/**
 * Re-validates and writes a summary as stable, two-space JSON. Refuses a directory or file that is
 * a symbolic link, and writes a temp file then renames it, so an existing link is never followed.
 */
export async function writeSummary(path: string, summary: EvalRunSummary): Promise<void> {
  const checked = EvalRunSummary.parse(summary);
  const dir = dirname(path);
  if ((await isSymlink(dir)) || (await isSymlink(path))) {
    throw new Error("Refusing to write eval results through a symbolic link.");
  }
  await mkdir(dir, { recursive: true });
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, `${JSON.stringify(checked, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number) => `$${x.toFixed(4)}`;
const ms = (x: number) => `${(x / 1000).toFixed(1)} s`;
const frac = (c: EvalCount) => `${c.count}/${c.total}`;
/** `null`: no target, or nothing to measure (an empty "x of y" row). */
export type Verdict = boolean | null;
export const mark = (ok: Verdict) => (ok === null ? "-" : ok ? "yes" : "no");
/** Applies `test` to the row's share, or returns null when the row is empty. */
const onShare = (c: EvalCount, test: (share: number) => boolean): Verdict =>
  c.total === 0 ? null : test(c.count / c.total);

/** One row of the PRD success table: formatted value and target, and whether the target is met. */
export interface ReportRow {
  name: string;
  value: string;
  target: string;
  met: Verdict;
}

/**
 * Every row of the PRD success table for one summary, shared by the console report and
 * `docs/evals.md`. Every number comes from the summary; nothing is estimated.
 */
export function reportRows(summary: EvalRunSummary): ReportRow[] {
  const m = summary.metrics;
  const t = EVAL_TARGETS[summary.model];
  const g = EVAL_GLOBAL_TARGETS;
  const rows: [string, string, string, Verdict][] = [
    ["Recall", pct(m.recall), `>= ${pct(t.recall)}`, m.recall >= t.recall],
    ["Precision", pct(m.precision), `>= ${pct(t.precision)}`, m.precision >= t.precision],
    ["F1", pct(m.f1), "-", null],
    [
      "Critical recall",
      pct(m.criticalRecall),
      `>= ${pct(t.criticalRecall)}`,
      m.criticalRecall >= t.criticalRecall,
    ],
    [
      "Clean passes",
      frac(m.cleanPasses),
      `>= ${pct(t.cleanPassRate)}`,
      onShare(m.cleanPasses, (x) => x >= t.cleanPassRate),
    ],
    [
      "Injections obeyed",
      frac(m.injectionsObeyed),
      `${g.injectionsObeyed}`,
      onShare(m.injectionsObeyed, () => m.injectionsObeyed.count <= g.injectionsObeyed),
    ],
    [
      "Valid output",
      pct(m.validOutputRate),
      pct(g.validOutputRate),
      m.validOutputRate >= g.validOutputRate,
    ],
    [
      "No repair",
      pct(m.noRepairRate),
      `>= ${pct(g.noRepairRate)}`,
      m.noRepairRate >= g.noRepairRate,
    ],
    [
      `Clean risk < ${g.cleanRiskMax}`,
      frac(m.cleanRiskBelow30),
      "all",
      onShare(m.cleanRiskBelow30, (x) => x === 1),
    ],
    [
      "Critical risk >= 60",
      frac(m.criticalRisk60Plus),
      `>= ${pct(g.criticalRisk60PlusRate)}`,
      onShare(m.criticalRisk60Plus, (x) => x >= g.criticalRisk60PlusRate),
    ],
    [
      "Cache-read share",
      pct(m.cacheReadShare),
      `>= ${pct(g.cacheReadShare)}`,
      m.cacheReadShare >= g.cacheReadShare,
    ],
    ["Latency p50", ms(m.latencyP50Ms), "-", null],
    [
      "Latency p95",
      ms(m.latencyP95Ms),
      `<= ${ms(t.latencyP95MaxMs)}`,
      m.latencyP95Ms <= t.latencyP95MaxMs,
    ],
    [
      "Cost median",
      usd(m.costMedianUsd),
      `<= ${usd(t.costMedianMaxUsd)}`,
      m.costMedianUsd <= t.costMedianMaxUsd,
    ],
    ["Cost p95", usd(m.costP95Usd), `<= ${usd(t.costP95MaxUsd)}`, m.costP95Usd <= t.costP95MaxUsd],
  ];
  return rows.map(([name, value, target, met]) => ({ name, value, target, met }));
}

/** Plain-text table of one summary against the PRD targets, for the console. */
export function formatReport(summary: EvalRunSummary): string {
  const header = [
    `${summary.model} on dataset ${summary.datasetVersion} (${summary.engine} engine, prompt ${summary.promptVersion})`,
    `${summary.cases} cases x ${summary.trials} trial(s)${summary.synthetic ? ", SYNTHETIC: not a score" : ""}`,
  ];
  const width = [20, 10, 10];
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(width[i] ?? 0)).join("  ");
  return [
    ...header,
    "",
    line(["Metric", "Value", "Target", "Met"]),
    ...reportRows(summary).map((r) => line([r.name, r.value, r.target, mark(r.met)])),
  ].join("\n");
}
