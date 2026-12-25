import { z } from "zod";
import { ApiError, PostReviewRequest, ReviewRunRequest, RunEvent } from "@prc/shared";
import { PostRefusal } from "@/server/posting/reasons";

const schema = (s: z.ZodType, io: "input" | "output" = "output") =>
  z.toJSONSchema(s, { io, target: "draft-2020-12" }) as Record<string, unknown>;

/** What the post route returns on success (see `outcomeResponse`). */
const PostOk = z.object({
  ok: z.literal(true),
  alreadyPosted: z.boolean(),
  githubReviewId: z.number().int(),
  htmlUrl: z.string(),
  commentIdxs: z.array(z.number().int().nonnegative()),
});

/** What the post route returns on a refusal; `message` is always a fixed string. */
const PostRefused = z.object({
  ok: z.literal(false),
  reason: z.enum([...PostRefusal.options, "forbidden_origin", "bad_request"]),
  message: z.string(),
});

function strip(s: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...s };
  delete rest.$schema;
  return rest;
}

function markWriteOnly(s: Record<string, unknown>): Record<string, unknown> {
  const props = s.properties as Record<string, Record<string, unknown>> | undefined;
  if (props?.byoKey) props.byoKey = { ...props.byoKey, writeOnly: true };
  return s;
}

const json = (ref: string) => ({ "application/json": { schema: { $ref: ref } } });

/** OpenAPI 3.1 document generated from the shared Zod schemas. Deterministic. */
export function buildOpenApi(): Record<string, unknown> {
  // io "input": prUrl and byoKey are transforms, so the wire format is the input side.
  const runRequest = markWriteOnly(strip(schema(ReviewRunRequest, "input")));
  return {
    openapi: "3.1.0",
    info: {
      title: "PR Review Copilot API",
      version: "1.0.0",
      description:
        "PR Review Copilot API. Pull request content is untrusted data. The BYO key is write-only: it is never stored or returned.",
    },
    paths: {
      "/api/runs": {
        post: {
          operationId: "createRun",
          summary: "Start a review run and stream its events (SSE).",
          requestBody: { required: true, content: json("#/components/schemas/ReviewRunRequest") },
          responses: {
            "200": {
              description:
                "Server-sent events. Each frame is `event: <type>` with a JSON `data:` payload shaped like RunEvent; heartbeat frames carry no review data.",
              headers: {
                "x-run-id": {
                  description: "Id of the stored run.",
                  schema: { type: "string", format: "uuid" },
                },
              },
              content: {
                "text/event-stream": {
                  schema: { type: "string" },
                  itemSchema: { $ref: "#/components/schemas/RunEvent" },
                },
              },
            },
            "400": {
              description: "Invalid request.",
              content: json("#/components/schemas/ApiError"),
            },
            "403": {
              description: "Cross-origin request refused.",
              content: json("#/components/schemas/ApiError"),
            },
            "415": {
              description: "The content type is not application/json.",
              content: json("#/components/schemas/ApiError"),
            },
            "422": {
              description: "Public demo only: the request has no recorded example to replay.",
              content: json("#/components/schemas/ApiError"),
            },
            "429": {
              description: "Rate limited or daily budget exhausted.",
              content: json("#/components/schemas/ApiError"),
            },
            "500": {
              description: "The run could not be started.",
              content: json("#/components/schemas/ApiError"),
            },
            "503": {
              description:
                "The review engine is not configured or the budget guard is unavailable.",
              content: json("#/components/schemas/ApiError"),
            },
          },
        },
      },
      "/api/runs/{id}/post": {
        post: {
          operationId: "postReview",
          summary:
            "Post the selected comments of a finished run as one GitHub review (COMMENT only).",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          ],
          requestBody: { required: true, content: json("#/components/schemas/PostReviewRequest") },
          responses: {
            "200": {
              description: "Posted, or already posted (idempotent).",
              content: json("#/components/schemas/PostOk"),
            },
            default: {
              description:
                "Refused. 400 bad request or selection, 403 origin, allowlist or privacy, 404 unknown run, 409 stale head, not finished or in progress, 422 GitHub rejected, 502/503 upstream.",
              content: json("#/components/schemas/PostRefused"),
            },
          },
        },
      },
    },
    components: {
      schemas: {
        ReviewRunRequest: runRequest,
        RunEvent: strip(schema(RunEvent)),
        ApiError: strip(schema(ApiError)),
        PostReviewRequest: strip(schema(PostReviewRequest, "input")),
        PostOk: strip(schema(PostOk)),
        PostRefused: strip(schema(PostRefused)),
      },
    },
  };
}
