import { DEMO_READ_ONLY_BODY } from "./mode";

/** Largest request body any endpoint accepts in demo mode (the runs route allows 16 KiB). */
export const DEMO_MAX_BODY_BYTES = 16 * 1024;

/**
 * Every route handler, with what it does in demo mode. A test compares this table with the route
 * files on disk, so a new route fails the suite until someone classifies it here.
 * - `replay`: the handler serves recorded data and writes nothing in demo mode.
 * - `blocked`: mutates state; the guard refuses it.
 */
type RoutePolicy = { methods: string[]; demo: "replay" | "blocked" };
export const ROUTE_POLICY: Record<string, RoutePolicy> = {
  // Flips to `replay` in the PR that gives the handler a recorded-only demo branch.
  "/api/runs": { methods: ["POST"], demo: "blocked" },
  "/api/runs/[id]/post": { methods: ["POST"], demo: "blocked" },
};

/** Mutating requests that may pass in demo mode. Anything else that is not a read is refused. */
const WRITE_ALLOWLIST: ReadonlySet<string> = new Set(
  Object.entries(ROUTE_POLICY).flatMap(([path, p]) =>
    p.demo === "replay" ? p.methods.map((m) => `${m} ${path}`) : [],
  ),
);

/** Read routes under /api. Everything else under /api is denied, so a new route cannot leak. */
const API_READ_ALLOWLIST: ReadonlySet<string> = new Set<string>();

export type GuardInput = { method: string; pathname: string; headers: Headers };
export type GuardDecision =
  { allow: true } | { allow: false; status: 403 | 413; body: { error: string } };

const deny = (): GuardDecision => ({ allow: false, status: 403, body: DEMO_READ_ONLY_BODY });

export function demoGuard({ method, pathname, headers }: GuardInput): GuardDecision {
  const m = method.toUpperCase();
  let path: string;
  try {
    // Next routes on the decoded path, so `/%61pi/x` must not slip past the /api checks.
    path = decodeURIComponent(pathname).replace(/\/{2,}/g, "/");
  } catch {
    return deny();
  }
  if (path.length > 1) path = path.replace(/\/+$/, "");

  // A server action is a POST with this header, whatever the page it targets.
  if (headers.has("next-action")) return deny();

  const declared = headers.get("content-length");
  if (declared !== null && Number(declared) > DEMO_MAX_BODY_BYTES) {
    return { allow: false, status: 413, body: { error: "payload_too_large" } };
  }

  if (m === "GET" || m === "HEAD") {
    if (path === "/api" || path.startsWith("/api/")) {
      return API_READ_ALLOWLIST.has(path) ? { allow: true } : deny();
    }
    return { allow: true };
  }
  if (m === "OPTIONS") return { allow: true };
  return WRITE_ALLOWLIST.has(`${m} ${path}`) ? { allow: true } : deny();
}
