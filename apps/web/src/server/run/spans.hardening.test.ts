import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import type { RunEvent } from "@prc/shared";
import { expect, it } from "vitest";
import { APP_TRACER_SCOPE } from "@/server/telemetry/tracer";
import { withRunSpans } from "./spans";
import { collect, couponEvents, from } from "./testing";

function setup() {
  const memory = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: memory })],
  });
  return { memory, tracer: provider.getTracer(APP_TRACER_SCOPE) };
}
const parentOf = (s: { parentSpanContext?: { spanId: string } }) => s.parentSpanContext?.spanId;

it("builds review.run > review.turn > review.tool_call", async () => {
  const { memory, tracer } = setup();
  await collect(withRunSpans(from(couponEvents()), tracer));
  const spans = memory.getFinishedSpans();
  const run = spans.find((s) => s.name === "review.run");
  const turns = spans.filter((s) => s.name === "review.turn");
  expect(turns.length).toBeGreaterThan(0);
  for (const t of turns) expect(parentOf(t)).toBe(run?.spanContext().spanId);
  const tools = spans.filter((s) => s.name === "review.tool_call");
  for (const tool of tools) {
    const turn = turns.find((t) =>
      t.attributes["review.turn"] === undefined ? false : t.spanContext().spanId === parentOf(tool),
    );
    expect(turn).toBeDefined();
  }
});

it("never reopens a turn when usage precedes tool.started", async () => {
  const { memory, tracer } = setup();
  const events: RunEvent[] = [
    ...couponEvents().slice(0, 2),
    {
      type: "usage",
      t: 5,
      turn: 1,
      request: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      total: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0.001,
    },
    { type: "tool.started", t: 6, seq: 1, turn: 1, tool: "get_pr_diff", input: {} },
    {
      type: "tool.finished",
      t: 7,
      seq: 1,
      ok: true,
      durationMs: 1,
      outputBytes: 1,
      truncated: false,
    },
  ];
  await collect(withRunSpans(from(events), tracer));
  const spans = memory.getFinishedSpans();
  expect(spans.filter((s) => s.name === "review.turn")).toHaveLength(1);
  const run = spans.find((s) => s.name === "review.run");
  expect(parentOf(spans.find((s) => s.name === "review.tool_call")!)).toBe(
    run?.spanContext().spanId,
  );
});

it("exports only registered tool names and RunErrorCode values", async () => {
  const { memory, tracer } = setup();
  const events: RunEvent[] = [
    ...couponEvents().slice(0, 2),
    { type: "tool.started", t: 1, seq: 1, turn: 1, tool: "evil-TOOL-name", input: {} },
    {
      type: "tool.finished",
      t: 2,
      seq: 1,
      ok: false,
      errorCode: "leaked secret text",
      durationMs: 1,
      outputBytes: 0,
      truncated: false,
    },
    { type: "tool.started", t: 3, seq: 2, turn: 1, tool: "get_pr_diff", input: {} },
    {
      type: "tool.finished",
      t: 4,
      seq: 2,
      ok: false,
      errorCode: "timeout",
      durationMs: 1,
      outputBytes: 0,
      truncated: false,
    },
  ];
  await collect(withRunSpans(from(events), tracer));
  const tools = memory.getFinishedSpans().filter((s) => s.name === "review.tool_call");
  expect(tools.map((s) => s.attributes["review.tool.name"])).toEqual(["other", "get_pr_diff"]);
  expect(tools.map((s) => s.attributes["review.tool.error_code"])).toEqual(["other", "timeout"]);
});

it("carries no free text or status message for a failed run or a throwing source", async () => {
  const { memory, tracer } = setup();
  const base = couponEvents().slice(0, 2);
  const failed: RunEvent = {
    type: "run.finished",
    t: 9,
    status: "failed",
    errorCode: "model_error",
    errorMessage: "MSG-MARKER",
    turns: 0,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    costUsd: 0,
  };
  await collect(withRunSpans(from([...base, failed]), tracer));
  async function* boom(): AsyncGenerator<RunEvent> {
    yield* base;
    throw new Error("THROW-MARKER");
  }
  await collect(withRunSpans(boom(), tracer)).catch(() => {});
  const spans = memory.getFinishedSpans();
  const dump = JSON.stringify(spans.map((s) => [s.attributes, s.status, s.events]));
  expect(dump).not.toMatch(/MSG-MARKER|THROW-MARKER/);
  expect(spans.every((s) => s.status.message === undefined)).toBe(true);
  expect(spans.filter((s) => s.name === "review.run").every((s) => s.status.code === 2)).toBe(true);
});

it("does not copy short free-text markers into attributes", async () => {
  const { memory, tracer } = setup();
  const events = couponEvents().map((e): RunEvent => {
    if (e.type === "pr.loaded") return { ...e, title: "TITLE-MARK", skippedFiles: ["SKIP-MARK"] };
    if (e.type === "result")
      return {
        ...e,
        result: {
          ...e.result,
          summary: "SUMMARY-MARK",
          comments: e.result.comments.map((c) => ({ ...c, body: "BODY-MARK", title: "CT-MARK" })),
        },
      };
    if (e.type === "tool.started") return { ...e, input: { x: "INPUT-MARK" } };
    if (e.type === "status") return { ...e, message: "STATUS-MARK" };
    return e;
  });
  await collect(withRunSpans(from(events), tracer));
  const dump = JSON.stringify(memory.getFinishedSpans().map((s) => s.attributes));
  expect(dump).not.toMatch(/MARK/);
});
