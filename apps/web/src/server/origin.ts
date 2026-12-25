/**
 * Compares the `Origin` header with the host this request was sent to. Browsers send `Origin` on
 * every POST; "missing" therefore means a non-browser client.
 */
export function originOf(request: Request): "same" | "foreign" | "missing" {
  const origin = request.headers.get("origin");
  if (origin === null) return "missing";
  try {
    const host = new URL(origin).host;
    // Next may rewrite `request.url` to `localhost` when bound to 127.0.0.1, so the Host header
    // the browser actually used is accepted as well.
    return host === new URL(request.url).host || host === request.headers.get("host")
      ? "same"
      : "foreign";
  } catch {
    return "foreign";
  }
}
