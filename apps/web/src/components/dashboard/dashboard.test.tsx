import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BudgetStatus, RunSummary } from "@prc/shared";
import {
  BudgetTile,
  Comparison,
  LatencyCostPanel,
  RunsSection,
  SectionError,
  Skeleton,
} from "./dashboard";
import { BarChart } from "./bar-chart";

afterEach(cleanup);

const budget: BudgetStatus = {
  spentUsd: 0.5,
  reservedUsd: 0.25,
  remainingUsd: 1.25,
  dailyBudgetUsd: 2,
  runs: 3,
  runLimit: 20,
  resetAt: "2026-11-30T00:00:00.000Z",
} as BudgetStatus;

function run(over: Partial<RunSummary>): RunSummary {
  return {
    id: "r1",
    owner: "acme",
    repo: "api",
    prNumber: 7,
    model: "claude-haiku-5-5",
    source: "seed",
    status: "succeeded",
    riskScore: 62,
    usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 5, cacheWriteTokens: 0 },
    costUsd: 0.01,
    latencyMs: 1200,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    ...over,
  } as RunSummary;
}

describe("dashboard components", () => {
  it("budget shows progressbar, remaining testid and key/value rows", () => {
    render(<BudgetTile budget={budget} />);
    expect(screen.getByRole("progressbar", { name: "Daily budget used" })).toHaveAttribute(
      "aria-valuenow",
      "38",
    );
    expect(screen.getByTestId("budget-remaining")).toHaveTextContent("$1.25");
    expect(screen.getByText("3 / 20")).toBeInTheDocument();
  });

  it("runs table labels seed data, keeps rows and marks the active filter", () => {
    render(
      <RunsSection
        runs={[run({}), run({ id: "r2", model: "claude-sonnet-5-5", status: "timed_out" })]}
        filter="claude-sonnet-5-5"
        now={Date.now()}
      />,
    );
    expect(screen.getAllByTestId("run-row")).toHaveLength(1);
    expect(screen.getByText("Seed data")).toBeInTheDocument();
    expect(screen.getByText("Timed out")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sonnet 5.5" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("says when the statistics come from synthetic seed runs", () => {
    const now = Date.now();
    const seed = [run({}), run({ id: "r2" })];
    const { unmount } = render(
      <>
        <LatencyCostPanel runs={seed} now={now} />
        <Comparison runs={seed} now={now} />
      </>,
    );
    expect(screen.getByText("2 synthetic seed runs")).toBeInTheDocument();
    expect(screen.getByText(/2 of the 2 runs counted here are synthetic/)).toBeInTheDocument();
    unmount();
    const live = [run({ source: "live" })];
    render(
      <>
        <LatencyCostPanel runs={live} now={now} />
        <Comparison runs={live} now={now} />
      </>,
    );
    expect(screen.getByText("1 finished runs")).toBeInTheDocument();
    expect(screen.queryByText(/counted here are synthetic/)).toBeNull();
  });

  it("labels a replayed run as a synthetic sample", () => {
    render(<RunsSection runs={[run({ source: "recorded" })]} filter={null} now={Date.now()} />);
    expect(screen.getByText("Synthetic sample")).toBeInTheDocument();
  });

  it("empty filter result uses an empty state with a link", () => {
    render(<RunsSection runs={[run({})]} filter="claude-sonnet-5-5" now={Date.now()} />);
    const s = screen.getByRole("status");
    expect(within(s).getByRole("link", { name: "Open the playground" })).toBeInTheDocument();
  });

  it("section error is an alert; skeleton keeps label and height", () => {
    render(
      <>
        <SectionError what="The runs" />
        <Skeleton label="Loading runs" height="h-64" />
      </>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The runs could not be loaded.");
    expect(screen.getByRole("status", { name: "Loading runs" })).toHaveClass("h-64");
  });

  it("bar chart uses series tokens and has an accessible summary", () => {
    const { container } = render(
      <BarChart
        title="Latency"
        data={[{ label: "Haiku", value: 1, text: "1 s", series: "haiku" }]}
      />,
    );
    expect(screen.getByRole("img", { name: /Latency: Haiku 1 s/ })).toBeInTheDocument();
    expect(container.querySelector('[style*="width"]')).toHaveClass("bg-series-haiku");
  });
});
