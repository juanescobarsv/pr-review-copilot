import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { ReviewResult } from "@prc/shared";
import type { PrecisionOptions } from "@prc/agent/core";
import { loadDataset } from "./dataset.js";
import {
  DEFAULT_SWEEP,
  breakdown,
  countCases,
  metricStats,
  sweep,
  type Interval,
  type MetricStats,
} from "./stats.js";

/** `<model>.reviews.json`, written by every live eval run. */
export const ReviewsFile = z.object({
  promptVersion: z.string(),
  critic: z.boolean(),
  configId: z.string().nullable(),
  reviews: z.record(z.string(), ReviewResult),
});

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
/** `value [lo, hi]`; the interval always shows its denominator. */
export const ci = (i: Interval): string =>
  `${pct(i.value)} [${pct(i.lo)}, ${pct(i.hi)}] n=${String(i.n)}`;

function row(label: string, s: MetricStats): string {
  const clean =
    s.cleanPasses === null ? "-" : `${String(s.cleanPasses.count)}/${String(s.cleanPasses.total)}`;
  return `| ${label} | ${ci(s.precision)} | ${ci(s.recall)} | ${ci(s.f1)} | ${ci(s.criticalRecall)} | ${String(s.findings)} | ${clean} |`;
}

const HEADER =
  "| | Precision (Wilson 95%) | Recall (Wilson 95%) | F1 (bootstrap 95%) | Critical recall (Wilson 95%) | Findings | Clean passed |\n| --- | --- | --- | --- | --- | --- | --- |";

export interface StatsInput {
  version: string;
  reviewsPath: string;
  title: string;
  options: PrecisionOptions;
  optionsLabel: string;
}

/** Markdown for one run: the operating point with per-category and per-language rows, then the threshold sweep. */
export async function statsMarkdown(input: StatsInput): Promise<string> {
  const ds = await loadDataset({ version: input.version });
  const file = ReviewsFile.parse(JSON.parse(await readFile(input.reviewsPath, "utf8")));
  const reviews = new Map(Object.entries(file.reviews));
  const at = countCases(ds.cases, reviews, input.options);
  const lines = [
    `#### ${input.title}`,
    "",
    `Dataset ${input.version} (${String(ds.cases.length)} cases), prompt \`${file.promptVersion}\`, critic ${file.critic ? "on" : "off"}. Operating point: ${input.optionsLabel}. Intervals are 95%; n is the denominator.`,
    "",
    HEADER,
    row("Overall", metricStats(at)),
  ];
  for (const [k, s] of Object.entries(breakdown(at, "category")))
    lines.push(row(`category: ${k} (${String(s.cases)} cases)`, s));
  for (const [k, s] of Object.entries(breakdown(at, "language")))
    lines.push(row(`language: ${k} (${String(s.cases)} cases)`, s));
  lines.push("", "Precision/recall trade-off over the same stored reviews:", "", HEADER);
  const configs = DEFAULT_SWEEP.filter((c) => file.critic || c.options.dropUnsupported !== true);
  for (const r of sweep(ds.cases, reviews, configs)) lines.push(row(r.label, r.stats));
  return lines.join("\n");
}

/** `tsx src/stats-report.ts <version> <reviews.json> [--min-confidence N] [--critic] [--title T]` */
async function main(argv: readonly string[]): Promise<void> {
  const [version, path, ...rest] = argv;
  if (version === undefined || path === undefined) {
    throw new Error(
      "usage: stats-report <version> <reviews.json> [--min-confidence N] [--critic] [--title T]",
    );
  }
  const flag = (n: string): string | undefined => {
    const i = rest.indexOf(n);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const min = flag("--min-confidence");
  const critic = rest.includes("--critic");
  const options: PrecisionOptions = {
    ...(min === undefined ? {} : { minConfidence: Number(min) }),
    ...(critic ? { dropUnsupported: true } : {}),
  };
  const optionsLabel =
    min === undefined && !critic
      ? "no filter"
      : [min === undefined ? null : `confidence >= ${min}`, critic ? "critic" : null]
          .filter(Boolean)
          .join(" + ");
  console.log(
    await statsMarkdown({
      version,
      reviewsPath: resolve(path),
      title: flag("--title") ?? path,
      options,
      optionsLabel,
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : "failed");
    process.exit(1);
  });
}
