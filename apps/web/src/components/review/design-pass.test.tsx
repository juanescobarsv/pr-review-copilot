import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CategoryBadge, SeverityBadge } from "./badges";
import { RiskGauge } from "./risk-gauge";
import { ToolTrace } from "@/components/run";

afterEach(cleanup);

describe("T43 design pass", () => {
  it("severity badges carry an icon and a label for every level", () => {
    const { container, rerender } = render(<SeverityBadge severity="critical" />);
    expect(container).toHaveTextContent("◆");
    expect(screen.getByText("Critical")).toHaveClass("text-critical-fg");
    rerender(<SeverityBadge severity="major" />);
    expect(container).toHaveTextContent("▲");
    rerender(<SeverityBadge severity="minor" />);
    expect(container).toHaveTextContent("●");
    rerender(<SeverityBadge severity="info" />);
    expect(container).toHaveTextContent("○");
    rerender(<CategoryBadge category="security" />);
    expect(screen.getByText("security")).toBeInTheDocument();
  });

  it("risk gauge is the dial: a named meter with visible text and a band label", () => {
    render(<RiskGauge score={80} />);
    expect(screen.getByRole("meter", { name: "Risk score" })).toHaveAttribute(
      "aria-valuenow",
      "80",
    );
    expect(screen.getByText("Risk score")).toBeInTheDocument();
    expect(screen.getByText("Critical risk")).toBeInTheDocument();
  });

  it("tool trace shows the waterfall, the truncated note and the Input details", () => {
    render(
      <ToolTrace
        calls={[
          {
            seq: 1,
            turn: 1,
            tool: "get_pr_diff",
            input: { path: "a.ts" },
            state: "ok",
            durationMs: 120,
            truncated: true,
          },
        ]}
      />,
    );
    expect(screen.getByRole("list", { name: "Tool calls" })).toBeInTheDocument();
    expect(screen.getByText("output truncated")).toHaveClass("text-warning-fg");
    expect(screen.getByText("Input")).toBeInTheDocument();
    expect(screen.getByTestId("waterfall-bar")).toBeInTheDocument();
  });
});
