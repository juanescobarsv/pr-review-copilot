import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DataTable } from "./data-table";
import { Heatmap } from "./heatmap";
import { PageHeader } from "./page-header";
import { Panel } from "./panel";
import { riskBand } from "./risk";
import { RiskDial } from "./risk-dial";
import { RiskMeter } from "./risk-meter";
import { ScoreBar } from "./score-bar";
import { Skeleton } from "./skeleton";
import { Stat, StatGroup } from "./stat";
import { StatusPill, Tag } from "./status-pill";
import { formatDuration, layoutWaterfall, ToolCallWaterfall } from "./tool-call-waterfall";

afterEach(cleanup);

describe("Panel", () => {
  it("is a region named by its h2 title", () => {
    render(
      <Panel title="Recent runs" meta="7 of 128">
        body
      </Panel>,
    );
    const region = screen.getByRole("region", { name: "Recent runs" });
    expect(within(region).getByRole("heading", { level: 2 })).toHaveTextContent("Recent runs");
    expect(region).toHaveTextContent("7 of 128");
  });
});

describe("Stat", () => {
  it("renders label, value and unit inside a description list", () => {
    render(
      <StatGroup label="Run stats">
        <Stat label="Latency p95" value="22.4" unit="s" testId="p95" />
      </StatGroup>,
    );
    expect(screen.getByRole("term")).toHaveTextContent("Latency p95");
    expect(screen.getByTestId("p95")).toHaveTextContent("22.4");
    expect(screen.getByTestId("p95").className).toContain("font-mono");
  });
});

describe("Stat dataStat and PageHeader mono", () => {
  it("exposes data-stat on the value and sets a mono title on request", () => {
    render(
      <StatGroup label="Run stats">
        <Stat label="Cost" value="$0.01" dataStat="Cost" />
      </StatGroup>,
    );
    expect(screen.getByText("$0.01")).toHaveAttribute("data-stat", "Cost");
    render(<PageHeader title="acme/shop #7" mono />);
    expect(screen.getByRole("heading", { level: 1 }).className).toContain("font-mono");
  });
});

describe("StatGroup columns", () => {
  it("uses fixed columns when asked, auto-fit otherwise", () => {
    const { rerender } = render(
      <StatGroup label="Fixed" columns={5}>
        <Stat label="a" value="1" />
      </StatGroup>,
    );
    expect(screen.getByLabelText("Fixed").className).toContain("lg:grid-cols-5");
    rerender(
      <StatGroup label="Auto">
        <Stat label="a" value="1" />
      </StatGroup>,
    );
    expect(screen.getByLabelText("Auto").className).toContain("auto-fit");
  });
});

describe("StatusPill and Tag", () => {
  it("always shows a text label next to a decorative icon", () => {
    render(<StatusPill tone="critical" icon="◆" label="Critical" />);
    const icon = screen.getByText("◆");
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(icon.parentElement).toHaveTextContent("Critical");
    render(<Tag>Haiku 5.5</Tag>);
    expect(screen.getByText("Haiku 5.5")).toBeInTheDocument();
  });
});

describe("risk bands", () => {
  it("uses 25 / 50 / 75 thresholds and clamps", () => {
    expect(riskBand(0).key).toBe("low");
    expect(riskBand(24).key).toBe("low");
    expect(riskBand(25).key).toBe("moderate");
    expect(riskBand(50).key).toBe("high");
    expect(riskBand(75).key).toBe("critical");
    expect(riskBand(140).key).toBe("critical");
    expect(riskBand(-3).key).toBe("low");
  });

  it("RiskMeter is a meter with a spoken value, and n/a without a score", () => {
    render(<RiskMeter score={61} />);
    const m = screen.getByRole("meter", { name: "Risk score" });
    expect(m).toHaveAttribute("aria-valuenow", "61");
    expect(m).toHaveAttribute("aria-valuetext", "61 out of 100, high risk");
    expect(screen.getByText("High")).toBeInTheDocument();
    cleanup();
    render(<RiskMeter score={null} />);
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.getByText("n/a")).toBeInTheDocument();
  });

  it("RiskDial shows the numeral, the band and an arc proportional to the score", () => {
    render(<RiskDial score={82} />);
    const m = screen.getByRole("meter", { name: "Risk score" });
    expect(m).toHaveAttribute("aria-valuetext", "82 out of 100, critical risk");
    expect(m).toHaveTextContent("82");
    expect(screen.getByText("Critical risk")).toBeInTheDocument();
    const arc = screen.getByTestId("risk-dial-arc");
    const [len] = arc.getAttribute("stroke-dasharray")!.split(" ").map(Number);
    const full = ((2 * Math.PI * 34 * 270) / 360) * 0.82;
    expect(len).toBeCloseTo(full, 3);
    cleanup();
    render(<RiskDial score={0} />);
    expect(screen.queryByTestId("risk-dial-arc")).toBeNull();
    expect(screen.getByText("Low risk")).toBeInTheDocument();
  });
});

describe("DataTable", () => {
  const rows = [
    { id: "a", name: "alpha", n: 1 },
    { id: "b", name: "beta", n: 2000 },
  ];
  it("renders a captioned, keyboard-scrollable table with row headers and numeric cells", () => {
    render(
      <DataTable
        caption="Things"
        rows={rows}
        rowKey={(r) => r.id}
        rowProps={(r) => ({ "data-testid": `row-${r.id}` })}
        columns={[
          { key: "name", header: "Name", cell: (r) => r.name, rowHeader: true },
          { key: "n", header: "Count", cell: (r) => r.n.toLocaleString("en-US"), numeric: true },
        ]}
      />,
    );
    const table = screen.getByRole("table", { name: "Things" });
    expect(screen.getByRole("region", { name: "Things" })).toHaveAttribute("tabindex", "0");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Name", "Count"]);
    expect(within(table).getByRole("rowheader", { name: "beta" })).toBeInTheDocument();
    const cell = within(screen.getByTestId("row-b")).getByText("2,000");
    expect(cell.className).toContain("text-right");
  });
});

describe("Heatmap", () => {
  it("labels every cell pass or fail in text and summarizes the totals", () => {
    render(
      <Heatmap
        label="Per-case results"
        groups={[
          {
            label: "Defect",
            cells: [
              { id: "c01", pass: true },
              { id: "c02", pass: false, detail: "missed 1 of 2" },
            ],
          },
          { label: "Clean", cells: [{ id: "c03", pass: true }] },
        ]}
      />,
    );
    expect(screen.getByText("Per-case results: 2 of 3 passed")).toBeInTheDocument();
    expect(screen.getByText("c02 failed: missed 1 of 2")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Defect cases" }).children).toHaveLength(2);
    expect(screen.getByText("1/2")).toBeInTheDocument();
  });
});

describe("ScoreBar", () => {
  it("states score, target and whether the target is met", () => {
    render(<ScoreBar value={0.521} target={0.55} label="Precision" />);
    expect(
      screen.getByRole("img", { name: "Precision 0.521, target 0.55, not met" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("score-target")).toHaveStyle({
      left: "calc(55.00000000000001% - 1px)",
    });
  });

  it("exposes the bare number through data-metric", () => {
    const { container } = render(<ScoreBar value={0.5} label="Recall" metric="recall" />);
    expect(container.querySelector('[data-metric="recall"]')?.textContent).toBe("0.500");
  });
});

describe("ToolCallWaterfall", () => {
  const calls = [
    { seq: 1, turn: 1, tool: "get_pr_overview", state: "ok" as const, durationMs: 200 },
    { seq: 2, turn: 2, tool: "get_pr_diff", state: "ok" as const, durationMs: 300 },
    { seq: 3, turn: 2, tool: "get_file_content", state: "ok" as const, durationMs: 100 },
    { seq: 4, turn: 3, tool: "get_past_review_comments", state: "running" as const },
  ];

  it("starts same-turn calls together and the next turn after the slowest", () => {
    const { rows, totalMs } = layoutWaterfall(calls);
    expect(rows.map((r) => r.startMs)).toEqual([0, 200, 200, 500]);
    expect(totalMs).toBe(500);
    expect(layoutWaterfall([]).totalMs).toBe(0);
  });

  it("renders an ordered list with mono names, durations and state labels", () => {
    render(<ToolCallWaterfall calls={calls} renderDetail={(c) => <p>detail {c.seq}</p>} />);
    const list = screen.getByRole("list", { name: "Tool calls" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("get_pr_diff").className).toContain("font-mono");
    expect(screen.getByText("300 ms")).toBeInTheDocument();
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getAllByText("Done")).toHaveLength(3);
    expect(screen.getByText("detail 4")).toBeInTheDocument();
    expect(screen.getAllByTestId("waterfall-bar")[1]).toHaveStyle({ left: "40%", width: "60%" });
    expect(formatDuration(1500)).toBe("1.5 s");
  });

  it("marks failed calls and keeps a running bar inside the axis", () => {
    render(
      <ToolCallWaterfall
        calls={[
          { seq: 1, turn: 1, tool: "a", state: "ok", durationMs: 1000 },
          { seq: 2, turn: 2, tool: "b", state: "failed", durationMs: 0 },
        ]}
      />,
    );
    expect(screen.getByText("Failed")).toBeInTheDocument();
    const bar = screen.getAllByTestId("waterfall-bar")[1]!;
    expect(bar.className).toContain("bg-critical");
    const left = parseFloat(bar.style.left);
    const width = parseFloat(bar.style.width);
    expect(left + width).toBeLessThanOrEqual(100);
  });
});

describe("Skeleton", () => {
  it("is a named status with the caller's size", () => {
    render(<Skeleton label="Loading runs" className="h-[300px]" />);
    expect(screen.getByRole("status", { name: "Loading runs" }).className).toContain("h-[300px]");
  });
});
