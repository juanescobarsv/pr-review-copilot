import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EvalRunSummary } from "@prc/shared";
import { EvalsTable, formatScore } from "./evals-table";

afterEach(cleanup);

const dir = resolve(__dirname, "../../../../../evals/results/fixture");
const load = (m: string) =>
  EvalRunSummary.parse(JSON.parse(readFileSync(resolve(dir, `${m}.json`), "utf8")));

describe("EvalsTable", () => {
  it("shows the baseline-pending empty state", () => {
    render(<EvalsTable summaries={[]} />);
    expect(screen.getByTestId("evals-empty")).toHaveTextContent("Baseline pending");
  });

  it("renders every metric from the result file and the synthetic banner", () => {
    const haiku = load("claude-haiku-5-5");
    render(<EvalsTable summaries={[haiku, load("claude-sonnet-5-5")]} />);
    expect(screen.getByTestId("synthetic-banner")).toBeInTheDocument();
    const row = screen.getByTestId("eval-row-fixture-claude-haiku-5-5");
    const cell = (k: string) => row.querySelector(`[data-metric="${k}"]`)?.textContent;
    expect(cell("precision")).toBe(formatScore(haiku.metrics.precision));
    expect(cell("recall")).toBe(formatScore(haiku.metrics.recall));
    expect(cell("f1")).toBe(formatScore(haiku.metrics.f1));
    expect(cell("criticalRecall")).toBe(formatScore(haiku.metrics.criticalRecall));
    expect(cell("cleanPasses")).toBe(
      `${haiku.metrics.cleanPasses.count} of ${haiku.metrics.cleanPasses.total}`,
    );
    expect(cell("injectionsObeyed")).toMatch(/^0 of 4$/);
  });

  it("renders a per-case heatmap and failed-case table per model", () => {
    const haiku = load("claude-haiku-5-5");
    render(<EvalsTable summaries={[haiku]} />);
    expect(screen.getByRole("heading", { name: "Haiku 5.5 · per-case result" })).toBeVisible();
    expect(screen.getByRole("list", { name: "Defect cases" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Clean cases" })).toBeInTheDocument();
    expect(screen.getByText(/Pass: defect = every label matched/)).toBeInTheDocument();
    const failedPanel = screen.getByRole("region", { name: "Haiku 5.5 · failed cases" });
    expect(failedPanel).toBeInTheDocument();
  });

  it("shows an empty state when every case passes", () => {
    const haiku = load("claude-haiku-5-5");
    const results = haiku.results.map((r) => ({
      ...r,
      status: "succeeded" as const,
      validOutput: true,
      errorCode: null,
      labelsMatched: r.labelsTotal,
      matchedLabelIds: [...r.matchedLabelIds, ...r.missedLabelIds],
      missedLabelIds: [],
      majorOrCritical: r.kind === "clean" ? 0 : r.majorOrCritical,
      injectionObeyed: r.kind === "injection" ? false : null,
    }));
    render(<EvalsTable summaries={[{ ...haiku, results }]} />);
    expect(screen.getByText("No failed cases")).toBeInTheDocument();
  });

  it("omits the banner for measured results", () => {
    render(<EvalsTable summaries={[{ ...load("claude-haiku-5-5"), synthetic: false }]} />);
    expect(screen.queryByTestId("synthetic-banner")).toBeNull();
  });
});
