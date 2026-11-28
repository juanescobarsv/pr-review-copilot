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

  it("omits the banner for measured results", () => {
    render(<EvalsTable summaries={[{ ...load("claude-haiku-5-5"), synthetic: false }]} />);
    expect(screen.queryByTestId("synthetic-banner")).toBeNull();
  });
});
