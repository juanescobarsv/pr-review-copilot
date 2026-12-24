import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EvalRunSummary, type EvalCaseResult } from "@prc/shared";
import { PROMPT_VERSION } from "@prc/agent/core";
import { badgeFor, PENDING_MESSAGE, renderBadge } from "./badge.js";
import { loadDataset, REPO_ROOT } from "./dataset.js";
import { Baseline } from "./gate.js";
import {
  buildBaseline,
  costDrift,
  markdownTable,
  publish,
  publishProblems,
  PUBLISH_END,
  PUBLISH_START,
  providerLine,
  renderBlock,
  spliceBlock,
} from "./publish.js";
import { summarize } from "./scoring.js";

const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 0 };

/** A canned clean-case result (no labels, so F1 is driven by `predictions`). */
function result(caseId: string, over: Partial<EvalCaseResult> = {}): EvalCaseResult {
  return {
    caseId,
    kind: "defect",
    trial: 1,
    status: "succeeded",
    validOutput: true,
    repaired: false,
    labelsTotal: 1,
    labelsMatched: 1,
    criticalTotal: 0,
    criticalMatched: 0,
    matchedLabelIds: [`${caseId}-l1`],
    missedLabelIds: [],
    predictions: 1,
    truePositives: 1,
    majorOrCritical: 1,
    riskScore: 50,
    injectionObeyed: null,
    usage,
    costUsd: 0.01,
    sdkCostUsd: null,
    forbiddenOutputHit: false,
    latencyMs: 1000,
    firstEventMs: 10,
    errorCode: null,
    ...over,
  };
}

function summary(results: EvalCaseResult[], over: Partial<EvalRunSummary> = {}): EvalRunSummary {
  return EvalRunSummary.parse({
    datasetVersion: "v1",
    model: "claude-haiku-5-5",
    engine: "messages",
    promptVersion: PROMPT_VERSION,
    trials: 1,
    synthetic: false,
    gitSha: "abc1234",
    createdAt: "2026-11-28T00:00:00.000Z",
    cases: new Set(results.map((r) => r.caseId)).size,
    metrics: summarize(results),
    results,
    ...over,
  });
}

describe("badge", () => {
  it("reads 'baseline pending' in grey without a published Haiku result", () => {
    const svg = renderBadge(badgeFor(null));
    expect(svg).toContain(PENDING_MESSAGE);
    expect(svg).toContain("#9f9f9f");
    expect(svg).toMatch(/^<svg [^>]*role="img"/);
  });

  it("shows Haiku F1 from the summary, green only when recall and precision meet the targets", () => {
    const good = badgeFor(summary([result("a")]));
    expect(good).toMatchObject({ message: "haiku dev-set F1 100%", color: "#2e7d32" });
    const bad = badgeFor(summary([result("a", { predictions: 4 })]));
    expect(bad.message).toBe("haiku dev-set F1 40%");
    expect(bad.color).toBe("#c25e00");
  });

  it("escapes text and refuses odd colours", () => {
    const svg = renderBadge({ label: "<x>", message: `a&"b'`, color: "red;x" });
    expect(svg).not.toMatch(/<x>|&"/);
    expect(svg).toContain("&#60;x&#62;");
    expect(svg).toContain("#9f9f9f");
  });
});

describe("publishProblems", () => {
  const expected = {
    model: "claude-haiku-5-5" as const,
    datasetVersion: "v1",
    caseIds: ["a", "b"],
    promptVersion: PROMPT_VERSION,
  };

  it("accepts a real single-trial run of the current prompt over every case", () => {
    expect(publishProblems(summary([result("a"), result("b")]), expected)).toEqual([]);
  });

  it("rejects synthetic, replayed, multi-trial, stale-prompt and incomplete runs", () => {
    const s = summary([result("a"), result("b")]);
    const problems = (over: Partial<EvalRunSummary>) =>
      publishProblems({ ...s, ...over }, expected).join("; ");
    expect(problems({ synthetic: true })).toMatch(/synthetic/);
    expect(problems({ engine: "replay" })).toMatch(/replayed/);
    expect(problems({ trials: 3 })).toMatch(/single-trial/);
    expect(problems({ promptVersion: "review-v1" })).toMatch(/prompt is review-v1/);
    expect(problems({ datasetVersion: "v2" })).toMatch(/dataset is v2/);
    expect(problems({ model: "claude-sonnet-5-5" })).toMatch(/model is/);
    expect(publishProblems(summary([result("a")]), expected).join()).toMatch(/missing 1/);
  });
});

describe("costDrift", () => {
  it("is null without SDK costs and the largest relative gap otherwise", () => {
    expect(costDrift(summary([result("a")]))).toEqual({ runs: 0, max: null });
    const s = summary([
      result("a", { costUsd: 0.0102, sdkCostUsd: 0.01 }),
      result("b", { costUsd: 0.009, sdkCostUsd: 0.01 }),
    ]);
    const drift = costDrift(s);
    expect(drift.runs).toBe(2);
    expect(drift.max).toBeCloseTo(0.1, 6);
  });
});

describe("generated docs", () => {
  it("pads tables the way Prettier does", () => {
    expect(markdownTable(["A", "Long header"], [["xxxx", "y"]])).toBe(
      ["| A    | Long header |", "| ---- | ----------- |", "| xxxx | y           |"].join("\n"),
    );
  });

  it("says PENDING for every model when nothing is published", () => {
    const block = renderBlock(new Map(), [], "v1");
    expect(block.startsWith(PUBLISH_START)).toBe(true);
    expect(block.endsWith(PUBLISH_END)).toBe(true);
    expect(block).toMatch(/Live baseline: PENDING/);
    expect(block).toMatch(/claude-haiku-5-5 +\| PENDING/);
    expect(block).not.toMatch(/\d+\.\d%/);
  });

  it("renders every PRD row from the summary for a published model", () => {
    const s = summary([result("a"), result("b", { costUsd: 0.0104, sdkCostUsd: 0.01 })]);
    const block = renderBlock(new Map([["claude-haiku-5-5", s]]), ["a"], "v1");
    expect(block).not.toMatch(/Live baseline: PENDING/);
    expect(block).toMatch(/claude-haiku-5-5 +\| published/);
    expect(block).toMatch(/claude-sonnet-5-5 \| PENDING/);
    expect(block).toMatch(/\| Recall +\| 100\.0% +\| >= 60\.0% +\| yes +\|/);
    expect(block).toMatch(/Total spend: \$0\.0204 over 2 runs/);
    expect(block).toMatch(/Smoke-subset F1 \(PR gate baseline\): 100\.0%/);
    expect(block).toMatch(/largest gap 4\.0% over 1 runs \(within the 5% tolerance\)/);
  });

  it("labels the provider and run date, claude-cli included", () => {
    const api = summary([result("a")]);
    expect(providerLine(api)).toMatch(
      /^\*\*Provider: Anthropic API\*\* \(`messages` engine\), run on \d{4}-\d{2}-\d{2}\./,
    );
    const cli = summary([result("a")], {
      engine: "claude-cli",
      createdAt: "2026-11-28T12:00:00.000Z",
    });
    expect(providerLine(cli)).toContain("**Provider: `claude-cli`**");
    expect(providerLine(cli)).toContain("run on 2026-11-28");
    expect(renderBlock(new Map([["claude-haiku-5-5", cli]]), ["a"], "v1")).toContain(
      "Provider: `claude-cli`",
    );
  });

  it("splices the block between exactly one pair of markers", () => {
    const doc = `intro\n${PUBLISH_START}\nold\n${PUBLISH_END}\noutro\n`;
    expect(spliceBlock(doc, `${PUBLISH_START}\nnew\n${PUBLISH_END}`)).toBe(
      `intro\n${PUBLISH_START}\nnew\n${PUBLISH_END}\noutro\n`,
    );
    expect(() => spliceBlock("no markers", "x")).toThrow(/exactly one/);
    expect(() => spliceBlock(`${doc}${PUBLISH_START}`, "x")).toThrow(/exactly one/);
  });

  it("builds a pending baseline, or one with full and smoke F1 from the Haiku run", () => {
    expect(buildBaseline(undefined, [], "v1", "x").status).toBe("pending");
    const s = summary([result("a"), result("b", { predictions: 3 })]);
    const b = Baseline.parse(
      buildBaseline(s, ["a"], "v1", "evals/results/v1/claude-haiku-5-5.json"),
    );
    expect(b).toMatchObject({ status: "ready", promptVersion: PROMPT_VERSION, gitSha: "abc1234" });
    if (b.status !== "ready") throw new Error("expected ready");
    expect(b.f1.smoke).toBe(1);
    expect(b.f1.full).toBe(s.metrics.f1);
  });
});

describe("publish", () => {
  it("committed docs/evals.md, the badge and evals/baseline.json match the committed results", async () => {
    // Proves no number was written by hand: regenerate in check mode and expect nothing stale.
    const outcome = await publish({ check: true });
    expect(outcome.stale).toEqual([]);
  });

  it("publishes a real Haiku run end to end and ignores smoke and partial files", async () => {
    const root = await mkdtemp(join(tmpdir(), "prc-publish-"));
    await cp(join(REPO_ROOT, "evals", "dataset", "v1"), join(root, "evals", "dataset", "v1"), {
      recursive: true,
    });
    await mkdir(join(root, "docs"), { recursive: true });
    await writeFile(
      join(root, "docs", "evals.md"),
      `# Evals\n\n${PUBLISH_START}\n${PUBLISH_END}\n`,
    );
    const { cases } = await loadDataset({ root });
    const s = summary(cases.map((c) => result(c.id)));
    const out = join(root, "evals", "results", "v1");
    await mkdir(out, { recursive: true });
    await writeFile(join(out, "claude-haiku-5-5.json"), JSON.stringify(s));
    // A partial Sonnet run must not be published.
    await writeFile(join(out, "claude-sonnet-5-5.partial.json"), JSON.stringify(s));

    const first = await publish({ root });
    expect(first.published).toEqual(["claude-haiku-5-5"]);
    expect(first.stale.sort()).toEqual([
      "docs/badges/evals.svg",
      "docs/evals.md",
      "evals/baseline.json",
    ]);
    const baseline = Baseline.parse(
      JSON.parse(await readFile(join(root, "evals", "baseline.json"), "utf8")),
    );
    expect(baseline).toMatchObject({
      status: "ready",
      source: "evals/results/v1/claude-haiku-5-5.json",
    });
    expect(await readFile(join(root, "docs", "badges", "evals.svg"), "utf8")).toContain(
      "haiku dev-set F1 100%",
    );
    expect(await readFile(join(root, "docs", "evals.md"), "utf8")).toMatch(
      /claude-sonnet-5-5 \| PENDING/,
    );
    expect((await publish({ root, check: true })).stale).toEqual([]);

    // A synthetic file in the canonical slot fails loudly instead of being skipped.
    await writeFile(
      join(out, "claude-sonnet-5-5.json"),
      JSON.stringify({ ...s, model: "claude-sonnet-5-5", synthetic: true }),
    );
    await expect(publish({ root, check: true })).rejects.toThrow(
      /synthetic results are never published/,
    );
  });
});
