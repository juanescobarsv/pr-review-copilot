import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RunEvent } from "@prc/shared";
import { couponEvents } from "@/server/run/testing";
import { initialRunState, runReducer, type RunViewState } from "@/lib/run-stream";
import { RunTracePanel, ToolTrace, UsageTicker, RunNotices } from "./index";

afterEach(cleanup);

function reduceAll(events: RunEvent[]): RunViewState {
  return events.reduce<RunViewState>(
    (s, event) => runReducer(s, { type: "event", event }),
    runReducer(initialRunState, { type: "connecting" }),
  );
}

describe("run trace components", () => {
  it("renders the coupon run: ordered calls, durations, usage, notices", () => {
    const state = reduceAll(couponEvents());
    render(<RunTracePanel state={state} />);
    const items = within(screen.getByRole("list", { name: "Tool calls" })).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("get_pr_overview");
    expect(items[0]).toHaveTextContent("210 ms");
    expect(items[1]).toHaveTextContent("get_pr_diff");
    expect(
      screen.getByRole("list", { name: "Tool calls" }).textContent?.indexOf("get_pr_diff"),
    ).toBeGreaterThan(0);
    expect(screen.getByLabelText("Usage")).toHaveTextContent("$");
    expect(screen.getByRole("note")).toHaveTextContent("big.lock");
    expect(screen.getByRole("status")).toHaveTextContent("Finished");
  });

  it("announces progress in a polite live region and offers cancel while active", () => {
    const state = reduceAll(couponEvents().slice(0, 3));
    render(<RunTracePanel state={state} onCancel={() => {}} />);
    const live = screen.getByRole("status");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveTextContent("Reviewing the changes");
    expect(screen.getByRole("button", { name: "Cancel run" })).toBeEnabled();
  });

  it("shows skipped files even when partial is false", () => {
    render(<RunNotices partial={false} skippedFiles={["a.lock", "b.bin"]} />);
    expect(screen.getByRole("note")).toHaveTextContent("2 files were skipped");
    expect(screen.queryByText(/partly loaded/)).toBeNull();
    cleanup();
    const { container } = render(<RunNotices partial={false} skippedFiles={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("bounds the skipped list", () => {
    const files = Array.from({ length: 60 }, (_, i) => `f${i}.bin`);
    render(<RunNotices partial skippedFiles={files} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByText("and 40 more")).toBeInTheDocument();
  });

  it("shows a fixed message for errors, never server text", () => {
    const state = reduceAll([
      {
        type: "run.finished",
        t: 1,
        status: "failed",
        errorCode: "model_error",
        errorMessage: "<img src=x onerror=alert(1)> raw upstream detail",
        turns: 1,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costUsd: 0,
      },
    ]);
    render(<RunTracePanel state={state} onRetry={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("The model could not complete the review.");
    expect(document.body.innerHTML).not.toContain("upstream detail");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("renders tool input as text only, bounded, with prototype keys as data", () => {
    const input = JSON.parse(
      '{"__proto__":{"x":1},"constructor":"<img src=x onerror=alert(1)>","body":"' +
        "z".repeat(5000) +
        '"}',
    ) as Record<string, unknown>;
    const { container } = render(
      <ToolTrace calls={[{ seq: 1, turn: 1, tool: "<b>evil</b>", input, state: "running" }]} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    const pre = container.querySelector("pre");
    expect(pre?.textContent).toContain("__proto__");
    expect(pre?.textContent).toContain("<img src=x");
    expect(pre?.textContent?.length ?? 0).toBeLessThan(1100);
    expect(pre?.textContent).toContain("(truncated)");
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it("formats usage counters", () => {
    render(
      <UsageTicker
        usage={{ inputTokens: 1234, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 0 }}
        costUsd={0.00123}
        cacheReadShare={0.075}
      />,
    );
    expect(screen.getByLabelText("Usage")).toHaveTextContent("1,234");
    expect(screen.getByLabelText("Usage")).toHaveTextContent("8%");
    expect(screen.getByLabelText("Usage")).toHaveTextContent("$0.0012");
  });

  it("renders nothing when idle", () => {
    const { container } = render(<RunTracePanel state={initialRunState} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("RunErrorState retry button", () => {
  it("offers Try again only when a retry can succeed", async () => {
    const { RunErrorState } = await import("./run-notices");
    const onRetry = () => undefined;
    const { rerender } = render(<RunErrorState error={{ kind: "timeout" }} onRetry={onRetry} />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    for (const kind of ["no_recording", "github_not_found", "invalid_request"] as const) {
      rerender(<RunErrorState error={{ kind }} onRetry={onRetry} />);
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(screen.getByRole("alert").textContent).not.toBe("");
    }
  });
});
