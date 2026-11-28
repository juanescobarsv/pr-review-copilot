import { z } from "zod";
import type { PostRefusal } from "./reasons";
import { postReview, type PostDeps, type PostOutcome } from "./service";

const MAX_BODY_BYTES = 4096;

const PostBody = z.object({
  commentIdxs: z.array(z.number().int().min(0)).max(50),
});

const STATUS: Record<PostRefusal, number> = {
  run_not_found: 404,
  not_succeeded: 409,
  nothing_selected: 400,
  invalid_selection: 400,
  no_head_sha: 409,
  no_token: 503,
  not_allowlisted: 403,
  repo_public: 403,
  stale_head: 409,
  pr_unavailable: 502,
  in_progress: 409,
  already_posted: 409,
  github_rejected: 422,
  post_failed: 502,
};

const json = (body: unknown, status: number): Response =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

const fail = (reason: PostRefusal, message: string): Response =>
  json({ ok: false, reason, message }, STATUS[reason]);

/** Browsers send `Origin` on POSTs; a missing or mismatching one is refused. */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  try {
    const host = new URL(origin).host;
    // Next may rewrite `request.url` to `localhost` when bound to 127.0.0.1, so the Host header
    // the browser actually used is accepted as well.
    return host === new URL(request.url).host || host === request.headers.get("host");
  } catch {
    return false;
  }
}

export function outcomeResponse(outcome: PostOutcome): Response {
  return outcome.ok
    ? json(
        {
          ok: true,
          alreadyPosted: outcome.alreadyPosted,
          githubReviewId: outcome.githubReviewId,
          htmlUrl: outcome.htmlUrl,
          commentIdxs: outcome.commentIdxs,
        },
        200,
      )
    : fail(outcome.reason, outcome.message);
}

/** POST /api/runs/:id/post with `{ commentIdxs: number[] }`. */
export async function handlePost(
  request: Request,
  runId: string,
  deps: PostDeps,
): Promise<Response> {
  if (!sameOrigin(request)) {
    return json(
      { ok: false, reason: "forbidden_origin", message: "Cross-origin request refused." },
      403,
    );
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return json({ ok: false, reason: "bad_request", message: "The request body is invalid." }, 400);
  }
  let body: z.infer<typeof PostBody> | undefined;
  if (raw.length <= MAX_BODY_BYTES) {
    try {
      const parsed = PostBody.safeParse(JSON.parse(raw));
      if (parsed.success) body = parsed.data;
    } catch {
      body = undefined;
    }
  }
  if (!body) {
    return json({ ok: false, reason: "bad_request", message: "The request body is invalid." }, 400);
  }
  return outcomeResponse(await postReview({ runId, commentIdxs: body.commentIdxs }, deps));
}
