import { after } from "next/server";
import { ReviewRunRequest, type ApiError } from "@prc/shared";
import { getDb } from "@/db/client";
import { isPublicDemo } from "@/lib/demo/mode";
import { startDemoRun } from "@/server/demo/replay-run";
import { clientKey, demoRateLimiter } from "@/server/demo/rate-limit";
import { serverEnv } from "@/lib/env";
import { budgetGuardFromEnv } from "@/server/budget";
import { getGitHubReadPort } from "@/server/github/factory";
import { originOf } from "@/server/origin";
import { startRun } from "@/server/run/run-review";
import { readCappedText } from "@/server/run/body";
import { SSE_HEADERS } from "@/server/run/sse";

// 180 s: the engine times out at 170 s, leaving room to persist and reconcile (architecture §7).
export const maxDuration = 180;

const MAX_BODY_CHARS = 16 * 1024;
const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

function errorResponse(status: number, error: ApiError): Response {
  return new Response(JSON.stringify(error), { status, headers: JSON_HEADERS });
}

const invalid = (issues?: ApiError["issues"]): Response =>
  errorResponse(400, { code: "invalid_request", message: "The request is invalid.", issues });

export async function POST(request: Request): Promise<Response> {
  const receivedAtMs = Date.now();
  // A run can spend budget, so another website must not start one from a visitor's browser. The
  // JSON content type also makes a cross-site request need a preflight, which is never granted.
  if (originOf(request) === "foreign") {
    return errorResponse(403, {
      code: "invalid_request",
      message: "Cross-origin request refused.",
    });
  }
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") {
    return errorResponse(415, {
      code: "invalid_request",
      message: "The content type must be application/json.",
    });
  }
  const demo = isPublicDemo();
  if (demo && !(await demoRateLimiter().allow(clientKey(request.headers)))) {
    return new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { ...JSON_HEADERS, "retry-after": "600" },
    });
  }
  let text: string | null;
  try {
    text = await readCappedText(request, MAX_BODY_CHARS);
  } catch {
    return invalid();
  }
  if (text === null) return invalid();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return invalid([{ code: "invalid_json", path: [], message: "The body is not valid JSON" }]);
  }
  const parsed = ReviewRunRequest.safeParse(json);
  if (!parsed.success) {
    // Code, path and message only: the received input (a BYO key) never echoes back.
    return invalid(
      parsed.error.issues.slice(0, 50).map((i) => ({
        code: i.code,
        path: i.path.filter((p): p is string | number => typeof p !== "symbol"),
        message: i.message,
      })),
    );
  }

  if (demo) {
    // Recorded replay only: no database, budget, GitHub or model is reached from this branch.
    const demoResult = startDemoRun(parsed.data, request.signal);
    if (!demoResult.ok) return errorResponse(demoResult.status, demoResult.error);
    return new Response(demoResult.stream, {
      status: 200,
      headers: { ...SSE_HEADERS, "x-run-id": demoResult.runId },
    });
  }

  let result;
  try {
    const db = getDb();
    result = await startRun(
      parsed.data,
      receivedAtMs,
      {
        db,
        env: serverEnv(),
        budget: budgetGuardFromEnv(db),
        getPort: (target) => getGitHubReadPort(target),
        waitUntil: (work) => after(() => work),
      },
      request.signal,
    );
  } catch {
    console.error("run start failed");
    return errorResponse(500, { code: "internal", message: "The run could not be started." });
  }
  if (!result.ok) return errorResponse(result.status, result.error);
  return new Response(result.stream, {
    status: 200,
    headers: { ...SSE_HEADERS, "x-run-id": result.runId },
  });
}
