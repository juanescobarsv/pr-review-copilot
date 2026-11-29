import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { RunDetail, type ReviewResult } from "@prc/shared";
import { getSample } from "@/server/samples";
import { RunDetailView, toolCallViews } from "./run-detail";

afterEach(cleanup);

function couponResult(): ReviewResult {
  const sample = getSample("coupon-redemption");
  const last = [...(sample?.recording.events ?? [])].reverse().find((e) => e.type === "result");
  if (!last || last.type !== "result") throw new Error("missing result");
  return last.result as ReviewResult;
}

function makeRun(over: Partial<RunDetail> = {}): RunDetail {
  const result = couponResult();
  return RunDetail.parse({
    id: "11111111-1111-4111-8111-111111111111",
    prUrl: "https://github.com/acme/shop/pull/7",
    owner: "acme",
    repo: "shop",
    prNumber: 7,
    headSha: "a".repeat(40),
    source: "live",
    engine: "agent-sdk",
    model: "claude-haiku-5-5",
    keySource: "server",
    status: "succeeded",
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 3000, cacheWriteTokens: 0 },
    riskScore: result.riskScore,
    commentCount: result.comments.length,
    costUsd: 0.0123,
    latencyMs: 12_500,
    createdAt: "2026-11-27T12:00:00.000Z",
    summary: result.summary,
    result,
    partial: false,
    skippedFiles: [],
    repaired: false,
    turns: 3,
    sdkCostUsd: null,
    errorCode: null,
    errorMessage: null,
    finishedAt: "2026-11-27T12:00:12.500Z",
    toolCalls: [
      {
        seq: 0,
        turn: 1,
        tool: "get_pr_overview",
        input: {},
        ok: true,
        errorCode: null,
        durationMs: 210,
        outputBytes: 100,
        truncated: false,
        startedAt: "2026-11-27T12:00:01.000Z",
      },
      {
        seq: 1,
        turn: 1,
        tool: "get_pr_diff",
        input: { path: "<script>alert(1)</script>" },
        ok: false,
        errorCode: "not_found",
        durationMs: 1500,
        outputBytes: 0,
        truncated: false,
        startedAt: "2026-11-27T12:00:02.000Z",
      },
    ],
    post: null,
    ...over,
  });
}

describe("RunDetailView", () => {
  it("shows header stats, the ordered trace and the result", () => {
    render(<RunDetailView run={makeRun()} />);
    const stats = screen.getByLabelText("Run statistics");
    for (const text of [
      "Haiku 5.5",
      "Succeeded",
      "Live",
      "Server key",
      "$0.0123",
      "12.5 s",
      "(75%)",
    ]) {
      expect(stats).toHaveTextContent(text);
    }
    const items = within(screen.getByRole("list", { name: "Tool calls" })).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("get_pr_overview");
    expect(items[1]).toHaveTextContent("get_pr_diff");
    expect(screen.getByRole("meter", { name: "Risk score" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Post review" })).toBeInTheDocument();
  });

  it("shows the PR id as a mono h1 with the model tag and a status pill", () => {
    render(<RunDetailView run={makeRun()} />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent("acme/shop #7");
    expect(h1.className).toContain("font-mono");
    expect(screen.getByRole("region", { name: /Tool trace \(2\)/ })).toBeInTheDocument();
    expect(screen.getAllByText("Succeeded").length).toBeGreaterThan(1);
  });

  it("renders tool input as text, never markup", () => {
    const { container } = render(<RunDetailView run={makeRun()} />);
    expect(container.querySelector("script")).toBeNull();
  });

  it("selecting a comment updates the post panel", async () => {
    render(<RunDetailView run={makeRun()} />);
    const panel = screen.getByRole("region", { name: "Post review" });
    expect(panel).toHaveTextContent(/0 of 3/);
    await userEvent.click(screen.getAllByRole("checkbox")[0] as HTMLElement);
    expect(panel).toHaveTextContent(/1 of 3/);
  });

  it("explains a run without a result and does not mount the panel", () => {
    render(<RunDetailView run={makeRun({ result: null, status: "failed" })} />);
    expect(screen.getByTestId("no-result")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Post review" })).toBeNull();
  });

  it("never renders a stored result that fails the schema", () => {
    const bad = { ...makeRun(), result: { riskScore: "high" } } as unknown as RunDetail;
    render(<RunDetailView run={bad} />);
    expect(screen.getByTestId("no-result")).toBeInTheDocument();
  });
});

describe("helpers", () => {
  it("maps stored tool calls in order with ok/failed state", () => {
    const views = toolCallViews(makeRun());
    expect(views.map((v) => [v.tool, v.state])).toEqual([
      ["get_pr_overview", "ok"],
      ["get_pr_diff", "failed"],
    ]);
    expect(views[1]?.errorCode).toBe("not_found");
  });
});
