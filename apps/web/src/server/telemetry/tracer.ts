import { context, trace, type Tracer } from "@opentelemetry/api";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { otlpTracesUrl } from "@/lib/otlp";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import {
  BatchSpanProcessor,
  ConsoleSpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
  type SpanExporter,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace";

/**
 * ADR-024: attribute names a span may carry. Names, counts, durations, model, tokens and cost
 * only; never prompt text, tool input or output, PR content or key material.
 */
export const ALLOWED_SPAN_ATTRIBUTES: ReadonlySet<string> = new Set([
  "review.run_id",
  "review.model",
  "review.engine",
  "review.source",
  "review.status",
  "review.error_code",
  "review.turns",
  "review.turn",
  "review.input_tokens",
  "review.output_tokens",
  "review.cache_read_tokens",
  "review.cache_write_tokens",
  "review.cost_usd",
  "review.comment_count",
  "review.tool.name",
  "review.tool.seq",
  "review.tool.ok",
  "review.tool.duration_ms",
  "review.tool.output_bytes",
  "review.tool.truncated",
  "review.tool.error_code",
  "review.key_source",
  "review.risk_score",
  "review.repaired",
  "review.partial",
  "review.prompt_version",
  "review.sdk_cost_usd",
  "review.latency_ms",
  "review.first_event_ms",
]);

export const SERVICE_NAME = "pr-review-copilot-web";
/** Span names that may be exported; anything else from the app scope is dropped. */
export const ALLOWED_SPAN_NAMES: ReadonlySet<string> = new Set([
  "review.run",
  "review.turn",
  "review.tool_call",
]);

let warned = false;
function warnOnce(message: string): void {
  if (warned) return;
  warned = true;
  console.warn(message);
}

/** The only instrumentation scope that is exported; Next.js and other scopes are dropped. */
export const APP_TRACER_SCOPE = "prc.review";
export const MAX_ATTRIBUTE_STRING = 200;

export type SpanAttributeValue = string | number | boolean;

/** Keeps allowlisted names with bounded primitive values; everything else is dropped. */
export function filterSpanAttributes(
  attributes: Readonly<Record<string, unknown>>,
): Record<string, SpanAttributeValue> {
  const out: Record<string, SpanAttributeValue> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (!ALLOWED_SPAN_ATTRIBUTES.has(key)) continue;
    if (typeof value === "string") out[key] = value.slice(0, MAX_ATTRIBUTE_STRING);
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "boolean") out[key] = value;
  }
  return out;
}

/** The app's tracer; spans from any other scope never leave the process. */
export function getAppTracer(): Tracer {
  return trace.getTracer(APP_TRACER_SCOPE);
}

/**
 * Wraps an exporter so only the app's own scope is exported, attributes pass `filterSpanAttributes`
 * and span events and links (exceptions carry messages and stacks) are dropped.
 */
export function allowlistExporter(inner: SpanExporter): SpanExporter {
  return {
    export(spans, done) {
      const safe = spans
        .filter(
          (s) => s.instrumentationScope.name === APP_TRACER_SCOPE && ALLOWED_SPAN_NAMES.has(s.name),
        )
        .map(
          (s) =>
            Object.create(s, {
              attributes: { value: filterSpanAttributes(s.attributes), enumerable: true },
              events: { value: [], enumerable: true },
              links: { value: [], enumerable: true },
              // Next writes `err.message` into status.message; export the code only.
              status: { value: { code: s.status.code }, enumerable: true },
            }) as ReadableSpan,
        );
      if (safe.length === 0) return done({ code: 0 });
      inner.export(safe, done);
    },
    shutdown: () => inner.shutdown(),
    forceFlush: () => inner.forceFlush?.() ?? Promise.resolve(),
  };
}

/** Console spans are on by default (ADR-024); `OTEL_CONSOLE_EXPORTER=0` turns them off. */
export function consoleExporterEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.OTEL_CONSOLE_EXPORTER !== "0";
}

export interface TracerSetup {
  provider: TracerProvider;
  /** Exporters that are wired, in order. */
  exporters: Array<"console" | "otlp">;
}

export interface TracerOptions {
  /** `OTEL_EXPORTER_OTLP_ENDPOINT`; a missing or empty value means no OTLP exporter. */
  otlpEndpoint?: string | undefined;
  /** Wire the console exporter (default true; see `consoleExporterEnabled`). */
  consoleEnabled?: boolean;
  /** Test seam: replaces the console exporter. */
  consoleExporter?: SpanExporter;
  /** Test seam: replaces the OTLP exporter built from the URL. */
  otlpExporter?: (url: string) => SpanExporter;
}

/** Builds the provider; every exporter is wrapped by `allowlistExporter`. */
export function createTracerProvider(options: TracerOptions = {}): TracerSetup {
  const processors: SpanProcessor[] = [];
  const exporters: TracerSetup["exporters"] = [];
  if (options.consoleEnabled ?? true) {
    const exporter = options.consoleExporter ?? new ConsoleSpanExporter();
    processors.push(new SimpleSpanProcessor({ exporter: allowlistExporter(exporter) }));
    exporters.push("console");
  }
  const raw = options.otlpEndpoint?.trim();
  if (raw) {
    try {
      const url = otlpTracesUrl(raw);
      const exporter = options.otlpExporter?.(url) ?? new OTLPTraceExporter({ url });
      processors.push(new BatchSpanProcessor({ exporter: allowlistExporter(exporter) }));
      exporters.push("otlp");
    } catch {
      // A bad endpoint must not fail every request; the message never echoes the value.
      warnOnce("OTEL_EXPORTER_OTLP_ENDPOINT is invalid; the OTLP exporter is disabled");
    }
  }
  return {
    provider: new TracerProvider({
      resource: resourceFromAttributes({ "service.name": SERVICE_NAME }),
      spanProcessors: processors,
    }),
    exporters,
  };
}

/** Keeps a span's parent across `await` (Node `AsyncLocalStorage`). */
export function enableContextManager(): void {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
}

let registered: TracerSetup | undefined;

/** Registers the global provider and context manager once per process. */
export function registerTracing(options: TracerOptions = {}): TracerSetup {
  if (registered) return registered;
  const setup = createTracerProvider(options);
  enableContextManager();
  trace.setGlobalTracerProvider(setup.provider);
  registered = setup;
  return setup;
}
