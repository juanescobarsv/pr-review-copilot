import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EvalRunSummary, ModelId } from "@prc/shared";
import { PROMPT_VERSION } from "@prc/agent/core";
import { badgeFor, renderBadge } from "./badge.js";
import { DEFAULT_DATASET_VERSION, loadDataset, REPO_ROOT } from "./dataset.js";
import { Baseline, GATED_MODEL } from "./gate.js";
import { reportRows, resultsFile, mark } from "./report.js";
import { summarize } from "./scoring.js";

export const PUBLISH_START = "<!-- evals:publish:start -->";
export const PUBLISH_END = "<!-- evals:publish:end -->";

/** SDK-reported cost and `computeCostUsd` must agree within this share (ADR-023). */
export const COST_DRIFT_TOLERANCE = 0.05;

export interface PublishPaths {
  resultsDir: string;
  evalsMd: string;
  badge: string;
  baseline: string;
}

export function publishPaths(root: string, version: string): PublishPaths {
  return {
    resultsDir: join(root, "evals", "results", version),
    evalsMd: join(root, "docs", "evals.md"),
    badge: join(root, "docs", "badges", "evals.svg"),
    baseline: join(root, "evals", "baseline.json"),
  };
}

export interface Expected {
  model: ModelId;
  datasetVersion: string;
  caseIds: readonly string[];
  promptVersion: string;
}

/**
 * Why a results file may not be published: it must be a real (non-synthetic, non-replay),
 * single-trial run of the current prompt over every case of the dataset.
 */
export function publishProblems(s: EvalRunSummary, expected: Expected): string[] {
  const problems: string[] = [];
  if (s.synthetic) problems.push("synthetic results are never published");
  if (s.engine === "replay") problems.push("replayed results are never published");
  if (s.model !== expected.model) problems.push(`model is ${s.model}`);
  if (s.trials !== 1) problems.push(`expected a single-trial run, got ${String(s.trials)} trials`);
  if (s.datasetVersion !== expected.datasetVersion) {
    problems.push(`dataset is ${s.datasetVersion}, expected ${expected.datasetVersion}`);
  }
  if (s.promptVersion !== expected.promptVersion) {
    problems.push(`prompt is ${s.promptVersion}, expected ${expected.promptVersion}`);
  }
  const got = new Set(s.results.map((r) => r.caseId));
  const missing = expected.caseIds.filter((id) => !got.has(id));
  const extra = [...got].filter((id) => !expected.caseIds.includes(id));
  if (missing.length > 0 || extra.length > 0 || s.cases !== expected.caseIds.length) {
    problems.push(
      `cases do not match the dataset (missing ${String(missing.length)}, extra ${String(extra.length)})`,
    );
  }
  return problems;
}

/** Largest relative gap between SDK-reported and computed cost, over runs that report both. */
export function costDrift(s: EvalRunSummary): { runs: number; max: number | null } {
  const gaps = s.results
    .filter((r) => r.sdkCostUsd !== null && r.sdkCostUsd > 0)
    .map((r) => Math.abs(r.costUsd - (r.sdkCostUsd ?? 0)) / (r.sdkCostUsd ?? 1));
  return { runs: gaps.length, max: gaps.length === 0 ? null : Math.max(...gaps) };
}

/** Reads `evals/results/<version>/<model>.json` for every model; smoke and partial files are never read. */
export async function loadPublished(
  root: string,
  version: string,
): Promise<{ published: Map<ModelId, EvalRunSummary>; smokeIds: string[] }> {
  const [full, smoke] = await Promise.all([
    loadDataset({ version, subset: "full", root }),
    loadDataset({ version, subset: "smoke", root }),
  ]);
  const caseIds = full.cases.map((c) => c.id);
  const published = new Map<ModelId, EvalRunSummary>();
  for (const model of ModelId.options) {
    const file = resultsFile(publishPaths(root, version).resultsDir, model);
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw err;
    }
    const parsed = EvalRunSummary.safeParse(JSON.parse(raw));
    if (!parsed.success) throw new Error(`${model}.json is not a valid EvalRunSummary.`);
    const problems = publishProblems(parsed.data, {
      model,
      datasetVersion: version,
      caseIds,
      promptVersion: PROMPT_VERSION,
    });
    if (problems.length > 0)
      throw new Error(`${model}.json cannot be published: ${problems.join("; ")}.`);
    published.set(model, parsed.data);
  }
  return { published, smokeIds: smoke.cases.map((c) => c.id) };
}

/** The gate baseline: F1 of the published Haiku run, full and restricted to the smoke cases. */
export function buildBaseline(
  haiku: EvalRunSummary | undefined,
  smokeIds: readonly string[],
  version: string,
  source: string,
): Baseline {
  if (haiku === undefined) {
    return {
      status: "pending",
      datasetVersion: version,
      reason: "No real single-trial Haiku run on the full dataset has been published yet.",
    };
  }
  const smoke = haiku.results.filter((r) => smokeIds.includes(r.caseId));
  return Baseline.parse({
    status: "ready",
    datasetVersion: haiku.datasetVersion,
    model: haiku.model,
    engine: haiku.engine,
    promptVersion: haiku.promptVersion,
    gitSha: haiku.gitSha,
    createdAt: haiku.createdAt,
    source,
    f1: { full: haiku.metrics.f1, smoke: smoke.length === 0 ? 0 : summarize(smoke).f1 },
  });
}

/** A Markdown table padded the way Prettier formats it, so `format:check` accepts the output. */
export function markdownTable(
  header: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const widths = header.map((h, i) =>
    Math.max(3, h.length, ...rows.map((r) => (r[i] ?? "").length)),
  );
  const line = (cells: readonly string[]) =>
    `| ${widths.map((w, i) => (cells[i] ?? "").padEnd(w)).join(" | ")} |`;
  return [line(header), line(widths.map((w) => "-".repeat(w))), ...rows.map(line)].join("\n");
}

const usd = (x: number) => `$${x.toFixed(4)}`;

/** Who ran the model and when, so a published score always names its provider and date. */
export function providerLine(s: EvalRunSummary): string {
  const date = s.createdAt.slice(0, 10);
  return s.engine === "claude-cli"
    ? `**Provider: \`claude-cli\`** (Claude Code subscription, headless \`claude -p\`; ADR-050), run on ${date}. Spend below is the API list-price equivalent; the subscription billed no API credit.`
    : `**Provider: Anthropic API** (\`${s.engine}\` engine), run on ${date}.`;
}

function modelSection(s: EvalRunSummary, smokeIds: readonly string[]): string[] {
  const rows = reportRows(s).map((r) => [r.name, r.value, r.target, mark(r.met)]);
  const spend = s.results.reduce((sum, r) => sum + r.costUsd, 0);
  const failed = s.results.filter((r) => r.status !== "succeeded" || !r.validOutput);
  const drift = costDrift(s);
  const lines = [
    `### ${s.model}`,
    "",
    `${String(s.cases)} cases x ${String(s.trials)} trial, \`${s.engine}\` engine, prompt \`${s.promptVersion}\`, dataset ${s.datasetVersion}, commit \`${s.gitSha ?? "unknown"}\`, run at ${s.createdAt}.`,
    "",
    providerLine(s),
    "",
    markdownTable(["Metric", "Value", "Target", "Met"], rows),
    "",
    `- Total spend: ${usd(spend)} over ${String(s.results.length)} runs.`,
    `- Failed or invalid runs: ${failed.length === 0 ? "none" : failed.map((r) => `${r.caseId} (${r.errorCode ?? r.status})`).join(", ")}.`,
  ];
  if (s.model === GATED_MODEL) {
    const smoke = s.results.filter((r) => smokeIds.includes(r.caseId));
    if (smoke.length > 0) {
      lines.push(
        `- Smoke-subset F1 (PR gate baseline): ${(summarize(smoke).f1 * 100).toFixed(1)}%.`,
      );
    }
  }
  lines.push(
    drift.max === null
      ? "- SDK cost check: no run reported an SDK cost."
      : `- SDK cost check: largest gap ${(drift.max * 100).toFixed(1)}% over ${String(drift.runs)} runs (${drift.max <= COST_DRIFT_TOLERANCE ? "within" : "OVER"} the 5% tolerance${drift.max <= COST_DRIFT_TOLERANCE ? "" : ": correct the ADR-023 price table"}).`,
  );
  return lines;
}

/** The generated part of `docs/evals.md`. Every number comes from a published results file. */
export function renderBlock(
  published: ReadonlyMap<ModelId, EvalRunSummary>,
  smokeIds: readonly string[],
  version: string,
): string {
  const status = markdownTable(
    ["Model", "Live result"],
    ModelId.options.map((m) => [m, published.has(m) ? "published" : "PENDING"]),
  );
  const lines = [
    PUBLISH_START,
    `<!-- Generated by \`pnpm --filter @prc/evals evals:publish\` from evals/results/${version}. Do not edit by hand. -->`,
    "",
  ];
  if (!published.has(GATED_MODEL)) {
    lines.push(
      `**Live baseline: PENDING.** No real single-trial Haiku run on dataset ${version} has been published, so there are no scores to report. The badge reads "baseline pending" and the CI gate skips the F1 check until the runbook below has been followed.`,
      "",
    );
  }
  lines.push(status);
  for (const m of ModelId.options) {
    const s = published.get(m);
    if (s !== undefined) lines.push("", ...modelSection(s, smokeIds));
  }
  // Prettier wants a blank line between a table and the closing comment.
  lines.push("", PUBLISH_END);
  return lines.join("\n");
}

/** Replaces the generated block in `doc`; the markers must appear exactly once, in order. */
export function spliceBlock(doc: string, block: string): string {
  const start = doc.indexOf(PUBLISH_START);
  const end = doc.indexOf(PUBLISH_END);
  if (
    start < 0 ||
    end < start ||
    doc.indexOf(PUBLISH_START, start + 1) >= 0 ||
    doc.indexOf(PUBLISH_END, end + 1) >= 0
  ) {
    throw new Error("docs/evals.md needs exactly one evals:publish start and end marker.");
  }
  return doc.slice(0, start) + block + doc.slice(end + PUBLISH_END.length);
}

export interface PublishOutcome {
  /** Files whose committed content differs from what publish generates. */
  stale: string[];
  published: ModelId[];
}

/**
 * `pnpm evals:publish`: regenerates `docs/evals.md` (generated block), `docs/badges/evals.svg` and
 * `evals/baseline.json` from the committed results. With `check`, writes nothing and reports
 * which files are stale, so a test can prove no number was written by hand.
 */
export async function publish(options: {
  root?: string;
  version?: string;
  check?: boolean;
}): Promise<PublishOutcome> {
  const root = resolve(options.root ?? REPO_ROOT);
  const version = options.version ?? DEFAULT_DATASET_VERSION;
  const paths = publishPaths(root, version);
  const { published, smokeIds } = await loadPublished(root, version);
  const haiku = published.get(GATED_MODEL);
  const source = relative(root, resultsFile(paths.resultsDir, GATED_MODEL)).split("\\").join("/");
  const outputs: [string, string][] = [
    [
      paths.evalsMd,
      spliceBlock(await readFile(paths.evalsMd, "utf8"), renderBlock(published, smokeIds, version)),
    ],
    [paths.badge, renderBadge(badgeFor(haiku ?? null))],
    [
      paths.baseline,
      `${JSON.stringify(buildBaseline(haiku, smokeIds, version, source), null, 2)}\n`,
    ],
  ];
  const stale: string[] = [];
  for (const [file, content] of outputs) {
    const current = await readFile(file, "utf8").catch(() => null);
    if (current === content) continue;
    stale.push(relative(root, file));
    if (!options.check) {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content, "utf8");
    }
  }
  return { stale, published: [...published.keys()] };
}

async function main(): Promise<void> {
  const check = process.argv.includes("--check");
  const outcome = await publish({ check });
  const models =
    outcome.published.length === 0 ? "none (baseline pending)" : outcome.published.join(", ");
  console.log(`published models: ${models}`);
  if (check && outcome.stale.length > 0) {
    console.error(`stale: ${outcome.stale.join(", ")}; run pnpm --filter @prc/evals evals:publish`);
    process.exitCode = 1;
  } else if (!check) {
    console.log(
      outcome.stale.length === 0 ? "nothing changed" : `wrote ${outcome.stale.join(", ")}`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : "evals:publish failed");
    process.exitCode = 1;
  });
}
