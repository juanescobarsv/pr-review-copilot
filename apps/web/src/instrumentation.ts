/** Next.js calls this once per server instance (ADR-024: manual provider, no `@vercel/otel`). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { registerTracing, consoleExporterEnabled } = await import("./server/telemetry/tracer");
  // Read directly instead of `serverEnv()`: tracing must not require DATABASE_URL.
  const { isPublicDemo } = await import("./lib/demo/mode");
  registerTracing({
    // A public demo makes no outbound call, so traces stay on the console.
    otlpEndpoint: isPublicDemo() ? undefined : process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
    consoleEnabled: consoleExporterEnabled(process.env),
  });
}
