import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { expect, it } from "vitest";
import {
  ALLOWED_SPAN_ATTRIBUTES,
  ALLOWED_SPAN_NAMES,
  APP_TRACER_SCOPE,
  allowlistExporter,
} from "@/server/telemetry/tracer";
import { withRunSpans } from "./spans";
import { collect, couponEvents, from } from "./testing";

function setup() {
  const memory = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: memory })],
  });
  return { memory, tracer: provider.getTracer(APP_TRACER_SCOPE), provider };
}

it("emits run, turn and tool_call spans nested under the run", async () => {
  const { memory, tracer } = setup();
  const events = couponEvents();
  expect(await collect(withRunSpans(from(events), tracer))).toEqual(events);
  const spans = memory.getFinishedSpans();
  const names = new Set(spans.map((s) => s.name));
  expect(names).toEqual(new Set(["review.run", "review.turn", "review.tool_call"]));
  expect(spans.filter((s) => s.name === "review.run")).toHaveLength(1);
  expect(spans.filter((s) => s.name === "review.tool_call")).toHaveLength(
    events.filter((e) => e.type === "tool.started").length,
  );
  const run = spans.find((s) => s.name === "review.run");
  for (const s of spans.filter((x) => x.name !== "review.run")) {
    if (s.name === "review.turn") {
      expect(s.parentSpanContext?.spanId).toBe(run?.spanContext().spanId);
    }
    expect(s.spanContext().traceId).toBe(run?.spanContext().traceId);
  }
  expect(run?.attributes).toMatchObject({
    "review.model": "claude-haiku-5-5",
    "review.status": "succeeded",
    "review.partial": true,
    "review.comment_count": expect.any(Number),
    "review.cost_usd": expect.any(Number),
    "review.cache_read_tokens": expect.any(Number),
  });
  const turn = spans.find((s) => s.name === "review.turn");
  expect(turn?.attributes).toMatchObject({
    "review.input_tokens": expect.any(Number),
    "review.cache_write_tokens": expect.any(Number),
    "review.cost_usd": expect.any(Number),
  });
});

it("only uses allowlisted names and attributes, and no content leaks", async () => {
  const { memory, tracer } = setup();
  const events = couponEvents().map((e) =>
    e.type === "tool.started" ? { ...e, input: { path: "SECRET_PATH_TEXT" } } : e,
  );
  await collect(withRunSpans(from(events), tracer));
  const spans = memory.getFinishedSpans();
  for (const s of spans) {
    expect(ALLOWED_SPAN_NAMES.has(s.name)).toBe(true);
    for (const k of Object.keys(s.attributes)) expect(ALLOWED_SPAN_ATTRIBUTES.has(k)).toBe(true);
    expect(s.events).toEqual([]);
    expect(s.status.message).toBeUndefined();
  }
  const dump = JSON.stringify(spans.map((s) => s.attributes));
  expect(dump).not.toContain("SECRET_PATH_TEXT");
  const res = events.find((e) => e.type === "result");
  if (res?.type === "result") expect(dump).not.toContain(res.result.summary);
});

it("survives the exporter wrapper unchanged", async () => {
  const { memory, provider } = (() => {
    const m = new InMemorySpanExporter();
    const p = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter: allowlistExporter(m) })],
    });
    return { memory: m, provider: p };
  })();
  await collect(withRunSpans(from(couponEvents()), provider.getTracer(APP_TRACER_SCOPE)));
  expect(memory.getFinishedSpans().length).toBeGreaterThan(3);
});

it("ends open spans as errors when the stream is cancelled", async () => {
  const { memory, tracer } = setup();
  const gen = withRunSpans(from(couponEvents()), tracer);
  for (let i = 0; i < 4; i++) await gen.next(); // run.started, pr.loaded, status, tool.started
  await gen.return(undefined);
  const spans = memory.getFinishedSpans();
  expect(spans.map((s) => s.name).sort()).toEqual([
    "review.run",
    "review.tool_call",
    "review.turn",
  ]);
  expect(spans.find((s) => s.name === "review.run")?.attributes["review.status"]).toBe("cancelled");
});
