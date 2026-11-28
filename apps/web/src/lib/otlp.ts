/**
 * One validator for `OTEL_EXPORTER_OTLP_ENDPOINT`, shared by `env.ts` and the tracer. Messages are
 * fixed strings: they never echo the value, which may embed credentials.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

export type OtlpEndpointResult = { ok: true; url: URL } | { ok: false; reason: string };

export function parseOtlpEndpoint(raw: string): OtlpEndpointResult {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: "OTLP endpoint is not a valid URL" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, reason: "OTLP endpoint must be http(s)" };
  }
  if (u.username || u.password) {
    return { ok: false, reason: "OTLP endpoint must not contain credentials" };
  }
  if (u.protocol === "http:" && !LOCAL_HOSTS.has(u.hostname)) {
    return { ok: false, reason: "OTLP endpoint must use https unless it is localhost" };
  }
  return { ok: true, url: u };
}

/** Validated base URL to the traces URL (`/v1/traces` appended once); throws a fixed message. */
export function otlpTracesUrl(raw: string): string {
  const r = parseOtlpEndpoint(raw);
  if (!r.ok) throw new Error(r.reason);
  const u = r.url;
  u.hash = "";
  const path = u.pathname.replace(/\/+$/, "");
  u.pathname = path.endsWith("/v1/traces") ? path : `${path}/v1/traces`;
  return u.toString();
}
