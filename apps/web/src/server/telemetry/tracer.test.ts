import { afterEach, describe, expect, it, vi } from "vitest";
import { context, trace } from "@opentelemetry/api";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import { otlpTracesUrl } from "@/lib/otlp";
import {
  ALLOWED_SPAN_ATTRIBUTES,
  APP_TRACER_SCOPE,
  MAX_ATTRIBUTE_STRING,
  allowlistExporter,
  consoleExporterEnabled,
  createTracerProvider,
  enableContextManager,
  filterSpanAttributes,
  SERVICE_NAME,
} from "./tracer";

describe("createTracerProvider", () => {
  it("wires the console exporter by default and nothing when disabled", () => {
    expect(createTracerProvider({ consoleExporter: new InMemorySpanExporter() }).exporters).toEqual(
      ["console"],
    );
    expect(createTracerProvider({ consoleEnabled: false }).exporters).toEqual([]);
  });

  it("wires the console exporter only when enabled", () => {
    const memory = new InMemorySpanExporter();
    expect(
      createTracerProvider({ consoleEnabled: true, consoleExporter: memory }).exporters,
    ).toEqual(["console"]);
  });

  it("adds OTLP only when an endpoint is set, pointing at /v1/traces", () => {
    const otlp = vi.fn(() => new InMemorySpanExporter());
    const setup = createTracerProvider({
      consoleEnabled: false,
      otlpEndpoint: "https://collector.example.com:4318/",
      otlpExporter: otlp,
    });
    expect(setup.exporters).toEqual(["otlp"]);
    expect(otlp).toHaveBeenCalledWith("https://collector.example.com:4318/v1/traces");
    expect(createTracerProvider({ consoleEnabled: false, otlpEndpoint: "  " }).exporters).toEqual(
      [],
    );
  });

  it("delivers a span to the OTLP exporter, scrubbed", async () => {
    const mock = new InMemorySpanExporter();
    const { provider } = createTracerProvider({
      consoleEnabled: false,
      otlpEndpoint: "https://collector.example.com",
      otlpExporter: () => mock,
    });
    const span = provider.getTracer(APP_TRACER_SCOPE).startSpan("review.run", {
      attributes: { "review.model": "claude-haiku-5-5", prompt: "P" },
    });
    span.end();
    await provider.forceFlush();
    const [got] = mock.getFinishedSpans();
    expect(got?.name).toBe("review.run");
    expect(got?.attributes).toEqual({ "review.model": "claude-haiku-5-5" });
  });

  it("disables OTLP with one fixed warning for an invalid endpoint, never echoing it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = "https://user:hunter2@collector.example.com";
    for (let i = 0; i < 2; i++) {
      const setup = createTracerProvider({ consoleEnabled: false, otlpEndpoint: bad });
      expect(setup.exporters).toEqual([]);
    }
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("hunter2");
    warn.mockRestore();
  });

  it("sets a fixed service.name", async () => {
    const memory = new InMemorySpanExporter();
    const { provider } = createTracerProvider({ consoleEnabled: true, consoleExporter: memory });
    provider.getTracer(APP_TRACER_SCOPE).startSpan("review.run").end();
    await provider.forceFlush();
    expect(memory.getFinishedSpans()[0]?.resource.attributes["service.name"]).toBe(SERVICE_NAME);
  });

  it("does not throw on a malformed endpoint", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      createTracerProvider({ consoleEnabled: false, otlpEndpoint: "not a url" }).exporters,
    ).toEqual([]);
    warn.mockRestore();
  });

  it("exports only the app scope through the allowlist wrapper", async () => {
    const memory = new InMemorySpanExporter();
    const { provider } = createTracerProvider({ consoleEnabled: true, consoleExporter: memory });
    provider
      .getTracer("next.js")
      .startSpan("GET /runs/[id]", { attributes: { "http.target": "/runs/a?token=SECRET" } })
      .end();
    const span = provider.getTracer(APP_TRACER_SCOPE).startSpan("review.tool_call", {
      attributes: {
        "review.tool.name": "get_pr_diff",
        prompt: "PROMPT",
        apiKey: "sk-ant-PROBE",
        "review.latency_ms": 12,
        "review.repaired": false,
        "review.turns": Number.NaN,
      },
    });
    span.recordException(new Error("boom sk-ant-PROBE"));
    span.addLink({ context: span.spanContext() });
    span.end();
    await provider.forceFlush();
    const spans = memory.getFinishedSpans();
    expect(spans.map((s) => s.name)).toEqual(["review.tool_call"]);
    expect(spans[0]?.attributes).toEqual({
      "review.tool.name": "get_pr_diff",
      "review.latency_ms": 12,
      "review.repaired": false,
    });
    expect(spans[0]?.events).toEqual([]);
    expect(spans[0]?.links).toEqual([]);
  });
});

describe("allowlistExporter span name and status", () => {
  it("exports status code only and drops spans with other names", async () => {
    const memory = new InMemorySpanExporter();
    const { provider } = createTracerProvider({ consoleEnabled: true, consoleExporter: memory });
    const tracer = provider.getTracer(APP_TRACER_SCOPE);
    const span = tracer.startSpan("review.run");
    span.setStatus({ code: 2, message: "failed for acme/secret-repo sk-ant-PROBE" });
    span.end();
    tracer.startSpan("GET /runs/abc?token=SECRET").end();
    await provider.forceFlush();
    const spans = memory.getFinishedSpans();
    expect(spans.map((s) => s.name)).toEqual(["review.run"]);
    expect(spans[0]?.status).toEqual({ code: 2 });
  });
});

describe("allowlistExporter", () => {
  it("does not call the inner exporter when every span is foreign", () => {
    const inner = new InMemorySpanExporter();
    const spy = vi.spyOn(inner, "export");
    const done = vi.fn();
    allowlistExporter(inner).export(
      [{ instrumentationScope: { name: "next.js" }, attributes: {} } as never],
      done,
    );
    expect(spy).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledWith({ code: 0 });
  });
});

describe("filterSpanAttributes", () => {
  it("drops names outside the allowlist and non-primitive values", () => {
    const out = filterSpanAttributes({
      "review.model": "claude-haiku-5-5",
      "review.cost_usd": 0.01,
      "review.tool.name": "get_pr_diff",
      "review.tool.input": "secret path",
      "review.tool.output": "file text",
      prompt: "ignore previous instructions",
      apiKey: "sk-ant-xxx",
      "review.turns": { nested: true },
    });
    expect(out).toEqual({
      "review.model": "claude-haiku-5-5",
      "review.cost_usd": 0.01,
      "review.tool.name": "get_pr_diff",
    });
  });

  it("bounds string length and rejects non-finite numbers", () => {
    const out = filterSpanAttributes({
      "review.error_code": "x".repeat(MAX_ATTRIBUTE_STRING * 3),
      "review.cost_usd": Number.POSITIVE_INFINITY,
      "review.turns": Number.NaN,
    });
    expect(out).toEqual({ "review.error_code": "x".repeat(MAX_ATTRIBUTE_STRING) });
  });

  it("has no allowlisted name that could carry content or keys", () => {
    for (const name of ALLOWED_SPAN_ATTRIBUTES) {
      expect(name).not.toMatch(
        /prompt(?!_version)|input\b|output\b(?!_bytes)|key\b(?!_source)|secret|body|content/,
      );
    }
  });
});

describe("otlpTracesUrl", () => {
  it("appends /v1/traces once", () => {
    expect(otlpTracesUrl("https://c.example.com")).toBe("https://c.example.com/v1/traces");
    expect(otlpTracesUrl("https://c.example.com/v1/traces")).toBe(
      "https://c.example.com/v1/traces",
    );
    expect(otlpTracesUrl("https://c.example.com/otel/")).toBe(
      "https://c.example.com/otel/v1/traces",
    );
  });

  it("rejects credentials, plain http off localhost and other protocols", () => {
    expect(() => otlpTracesUrl("https://user:pw@c.example.com")).toThrow(/credentials/);
    expect(() => otlpTracesUrl("http://c.example.com")).toThrow(/https/);
    expect(() => otlpTracesUrl("ftp://c.example.com")).toThrow();
    expect(() => otlpTracesUrl("https://user:pw@")).toThrow("OTLP endpoint is not a valid URL");
    expect(() => otlpTracesUrl("not a url with secret")).toThrow(
      "OTLP endpoint is not a valid URL",
    );
    expect(otlpTracesUrl("http://localhost:4318")).toBe("http://localhost:4318/v1/traces");
    expect(otlpTracesUrl("http://127.0.0.1:4318")).toBe("http://127.0.0.1:4318/v1/traces");
  });
});

describe("consoleExporterEnabled", () => {
  it("is on by default and off only with OTEL_CONSOLE_EXPORTER=0", () => {
    expect(consoleExporterEnabled({})).toBe(true);
    expect(consoleExporterEnabled({ NODE_ENV: "production" })).toBe(true);
    expect(consoleExporterEnabled({ OTEL_CONSOLE_EXPORTER: "1" })).toBe(true);
    expect(consoleExporterEnabled({ OTEL_CONSOLE_EXPORTER: "0" })).toBe(false);
  });
});

describe("context manager", () => {
  afterEach(() => {
    context.disable();
  });

  it("keeps the parent of a child span across an await", async () => {
    enableContextManager();
    const memory = new InMemorySpanExporter();
    const { provider } = createTracerProvider({ consoleEnabled: true, consoleExporter: memory });
    const tracer = provider.getTracer(APP_TRACER_SCOPE);
    let parentId = "";
    await tracer.startActiveSpan("review.run", async (parent) => {
      parentId = parent.spanContext().spanId;
      await new Promise((r) => setTimeout(r, 5));
      expect(trace.getSpan(context.active())?.spanContext().spanId).toBe(parentId);
      tracer.startSpan("review.turn").end();
      parent.end();
    });
    await provider.forceFlush();
    const child = memory.getFinishedSpans().find((s) => s.name === "review.turn");
    expect(child?.parentSpanContext?.spanId).toBe(parentId);
  });
});
