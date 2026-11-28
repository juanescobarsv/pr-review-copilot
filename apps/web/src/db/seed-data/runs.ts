import { createHash } from "node:crypto";
import {
  computeCostUsd,
  GitSha,
  ReviewResult,
  type EngineKind,
  type ModelId,
  type RunErrorCode,
  type TokenUsage,
} from "@prc/shared";
import { getSample } from "@/server/samples";

/** The seeded sample whose runs track the fixture head (ADR-022: seed data is always labelled). */
export const COUPON_SAMPLE_ID = "coupon-redemption";

export interface SeedTool {
  tool: string;
  input: Record<string, unknown>;
  ok: boolean;
  errorCode?: string;
  durationMs: number;
  outputBytes: number;
  truncated?: boolean;
  /** 1-based model turn that issued the call. */
  turn: number;
}

export interface SeedRunSpec {
  key: string;
  owner: string;
  repo: string;
  prNumber: number;
  repoPrivate: boolean;
  model: ModelId;
  engine: EngineKind;
  status: "succeeded" | "failed" | "capped";
  keySource?: "server" | "byo";
  sampleId?: string;
  /** Explicit commit ids; otherwise derived from `key`. */
  headSha?: string;
  baseSha?: string;
  /** One entry per model request; `computeCostUsd` prices each one (ADR-023). */
  requests: TokenUsage[];
  latencyMs: number;
  firstEventMs: number;
  result?: ReviewResult;
  tools: SeedTool[];
  ageHours: number;
  partial?: boolean;
  skippedFiles?: string[];
  repaired?: boolean;
  errorCode?: RunErrorCode;
  errorMessage?: string;
}

/**
 * Named handles for the 12 seed runs. Specs and the dashboard use these instead of string keys.
 * Only the two coupon runs sit on the allowlisted fixture repo.
 */
export const SEED_RUN_KEYS = {
  couponCurrent: "coupon-current-haiku",
  couponStale: "coupon-stale-sonnet",
  publicRepo: "public-hello-world-haiku",
  privateUnlisted: "private-unlisted-sonnet",
  byo: "express-rate-limit-haiku",
  clean: "clean-docs-haiku",
  ordersPagination: "orders-pagination-sonnet",
  rateLimited: "rate-limited-haiku",
  modelError: "model-error-haiku",
  maxTurnsSonnet: "max-turns-sonnet",
  maxTurnsHaiku: "max-turns-haiku",
  largePartial: "large-pr-partial-haiku",
} as const;

/** A fixed, well-formed 40-hex id per (key, role); never a real commit. */
export function seedSha(key: string, role: "head" | "base"): string {
  return createHash("sha1").update(`prc-seed:${key}:${role}`).digest("hex");
}

/** Stable UUID (version 5 layout) so re-seeding replaces rows instead of duplicating them. */
export function seedUuid(name: string): string {
  const h = createHash("sha1").update(`prc-seed:${name}`).digest("hex");
  const variant = ((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

const u = (
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens = 0,
  cacheWriteTokens = 0,
): TokenUsage => ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens });

const overview: SeedTool = {
  tool: "get_pr_overview",
  input: {},
  ok: true,
  durationMs: 180,
  outputBytes: 1500,
  turn: 1,
};
const diff = (turn = 1, bytes = 7200, truncated = false): SeedTool => ({
  tool: "get_pr_diff",
  input: {},
  ok: true,
  durationMs: 320,
  outputBytes: bytes,
  truncated,
  turn,
});
const file = (path: string, turn: number, bytes = 2400): SeedTool => ({
  tool: "get_file_content",
  input: { path },
  ok: true,
  durationMs: 150,
  outputBytes: bytes,
  turn,
});
const past = (turn: number): SeedTool => ({
  tool: "get_past_review_comments",
  input: {},
  ok: true,
  durationMs: 130,
  outputBytes: 900,
  turn,
});

const parse = (r: unknown): ReviewResult => ReviewResult.parse(r);

function couponTools(): { tools: SeedTool[]; result: ReviewResult; requests: TokenUsage[] } {
  const sample = getSample(COUPON_SAMPLE_ID);
  if (!sample) throw new Error(`Sample "${COUPON_SAMPLE_ID}" is missing`);
  const found = sample.recording.events.find((e) => e.type === "result");
  if (found?.type !== "result") throw new Error("Coupon recording has no result");
  const tools: SeedTool[] = [];
  const started = new Map<number, SeedTool>();
  const requests: TokenUsage[] = [];
  for (const e of sample.recording.events) {
    if (e.type === "tool.started") {
      const t: SeedTool = {
        tool: e.tool,
        input: e.input,
        ok: true,
        durationMs: 0,
        outputBytes: 0,
        turn: e.turn,
      };
      started.set(e.seq, t);
      tools.push(t);
    } else if (e.type === "tool.finished") {
      const t = started.get(e.seq);
      if (t) {
        t.ok = e.ok;
        t.durationMs = e.durationMs;
        t.outputBytes = e.outputBytes;
        t.truncated = e.truncated;
      }
    } else if (e.type === "usage") {
      requests.push(e.request);
    }
  }
  return { tools, result: parse(found.result), requests };
}

/** The 12 seed runs. Coupon runs derive from the sample and its recording, so they never go stale. */
export function seedRunSpecs(): SeedRunSpec[] {
  const sample = getSample(COUPON_SAMPLE_ID);
  if (!sample) throw new Error(`Sample "${COUPON_SAMPLE_ID}" is missing`);
  const coupon = couponTools();
  const sandbox = { owner: sample.ref.owner, repo: sample.ref.repo, prNumber: sample.ref.number };
  const stale = seedSha("coupon-stale", "head");

  const specs: SeedRunSpec[] = [
    {
      key: "coupon-current-haiku",
      ...sandbox,
      repoPrivate: true,
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      status: "succeeded",
      sampleId: COUPON_SAMPLE_ID,
      headSha: sample.headSha,
      baseSha: sample.baseSha,
      requests: coupon.requests,
      latencyMs: 31_800,
      firstEventMs: 640,
      result: coupon.result,
      tools: coupon.tools,
      ageHours: 3,
    },
    {
      // Same PR, but the head moved since this review: posting must refuse it (ADR-019).
      key: "coupon-stale-sonnet",
      ...sandbox,
      repoPrivate: true,
      model: "claude-sonnet-5-5",
      engine: "agent-sdk",
      status: "succeeded",
      sampleId: COUPON_SAMPLE_ID,
      headSha: stale,
      baseSha: sample.baseSha,
      requests: [u(2700, 160, 0, 1900), u(1000, 260, 3900, 1200), u(800, 1250, 5600, 700)],
      latencyMs: 58_400,
      firstEventMs: 910,
      result: coupon.result,
      tools: coupon.tools,
      ageHours: 30,
    },
    {
      key: "public-hello-world-haiku",
      owner: "demo-open",
      repo: "hello-world",
      prNumber: 2,
      repoPrivate: false,
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      status: "succeeded",
      requests: [u(2100, 130, 0, 1500), u(700, 480, 3100, 400)],
      latencyMs: 17_900,
      firstEventMs: 520,
      result: parse({
        summary: "Small README change. One wording fix is worth making; nothing risky.",
        riskScore: 12,
        comments: [
          {
            path: "README",
            line: 1,
            severity: "info",
            category: "style",
            title: "Prefer a full sentence",
            body: "The greeting reads as a fragment; a full sentence is clearer for new readers.",
          },
        ],
      }),
      tools: [overview, diff(1, 900), file("README", 2, 300)],
      ageHours: 6,
    },
    {
      key: "private-unlisted-sonnet",
      owner: "acme-internal",
      repo: "billing-service",
      prNumber: 58,
      repoPrivate: true,
      model: "claude-sonnet-5-5",
      engine: "messages",
      status: "succeeded",
      requests: [u(5200, 220, 0, 3600), u(1600, 340, 7400, 1900), u(1400, 1400, 11_200, 800)],
      latencyMs: 64_200,
      firstEventMs: 880,
      result: parse({
        summary:
          "Retries a payment capture without an idempotency key, so a timeout can double charge. Error handling swallows the provider failure.",
        riskScore: 78,
        comments: [
          {
            path: "src/billing/capture.ts",
            line: 44,
            severity: "critical",
            category: "bug",
            title: "Retry can double charge",
            body: "The capture is retried after a timeout without an idempotency key. Send the same key on every attempt.",
          },
          {
            path: "src/billing/capture.ts",
            line: 61,
            severity: "major",
            category: "maintainability",
            title: "Provider error is swallowed",
            body: "The catch block returns null, so callers cannot tell a failed capture from an empty one. Rethrow or return a typed error.",
          },
        ],
      }),
      tools: [overview, diff(1), file("src/billing/capture.ts", 2, 3900), past(3)],
      ageHours: 12,
    },
    {
      key: "express-rate-limit-haiku",
      owner: "demo-open",
      repo: "http-kit",
      prNumber: 6012,
      repoPrivate: false,
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      status: "succeeded",
      keySource: "byo",
      requests: [u(3300, 170, 0, 2300), u(1100, 390, 4800, 1500), u(900, 1050, 7100, 500)],
      latencyMs: 28_300,
      firstEventMs: 710,
      result: parse({
        summary:
          "Adds a rate-limit middleware. The window is never reset on error paths and the limit is not validated.",
        riskScore: 61,
        comments: [
          {
            path: "lib/middleware/rate-limit.js",
            line: 27,
            endLine: 31,
            severity: "major",
            category: "bug",
            title: "Window counter is not reset on error",
            body: "When the handler throws, the counter keeps its value and the client stays blocked past the window. Reset it in a finally block.",
          },
          {
            path: "lib/middleware/rate-limit.js",
            line: 12,
            severity: "minor",
            category: "bug",
            title: "Limit is not validated",
            body: "A negative or NaN limit disables the check silently. Validate the option when the middleware is created.",
          },
          {
            path: "test/rate-limit.js",
            line: 40,
            severity: "minor",
            category: "test",
            title: "No test for the reset window",
            body: "Add a test that advances time past the window and expects the next request to pass.",
          },
        ],
      }),
      tools: [overview, diff(1), file("lib/middleware/rate-limit.js", 2, 3100), past(3)],
      ageHours: 20,
    },
    {
      key: "clean-docs-haiku",
      owner: "demo-open",
      repo: "spoon-knife",
      prNumber: 31,
      repoPrivate: false,
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      status: "succeeded",
      requests: [u(1800, 110, 0, 1300), u(600, 210, 2700, 300)],
      latencyMs: 14_100,
      firstEventMs: 480,
      result: parse({
        summary: "Documentation-only change. No findings.",
        riskScore: 6,
        comments: [],
      }),
      tools: [overview, diff(1, 1100)],
      ageHours: 26,
    },
    {
      key: "orders-pagination-sonnet",
      owner: "acme-internal",
      repo: "orders-api",
      prNumber: 9,
      repoPrivate: true,
      model: "claude-sonnet-5-5",
      engine: "agent-sdk",
      status: "succeeded",
      requests: [u(4600, 200, 0, 3200), u(1500, 320, 6800, 1700), u(1100, 900, 10_000, 600)],
      latencyMs: 71_500,
      firstEventMs: 760,
      result: parse({
        summary:
          "Adds pagination to the orders list. The offset is not bounded and the last page repeats a row.",
        riskScore: 49,
        comments: [
          {
            path: "src/orders/repository.ts",
            line: 18,
            severity: "major",
            category: "bug",
            title: "Last page repeats a row",
            body: "The query uses `offset = page * size` with a 1-based page, so page 2 starts one row early. Use `(page - 1) * size`.",
            suggestion: "const offset = (page - 1) * size;",
          },
          {
            path: "src/orders/route.ts",
            line: 9,
            severity: "minor",
            category: "performance",
            title: "Page size is unbounded",
            body: "A client can request a huge page size. Clamp it to a maximum such as 100.",
          },
        ],
      }),
      tools: [
        overview,
        diff(1),
        file("src/orders/repository.ts", 2),
        file("src/orders/route.ts", 2, 1800),
      ],
      ageHours: 40,
    },
    {
      key: "rate-limited-haiku",
      owner: "demo-open",
      repo: "web-framework",
      prNumber: 70000,
      repoPrivate: false,
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      status: "failed",
      requests: [],
      latencyMs: 900,
      firstEventMs: 300,
      tools: [],
      ageHours: 8,
      errorCode: "github_rate_limited",
      errorMessage: "GitHub rate limit reached; retry after the reset time.",
    },
    {
      key: "model-error-haiku",
      owner: "demo-open",
      repo: "http-kit",
      prNumber: 6020,
      repoPrivate: false,
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      status: "failed",
      requests: [u(3100, 140, 0, 2200)],
      latencyMs: 24_700,
      firstEventMs: 650,
      tools: [
        overview,
        diff(1),
        {
          tool: "get_file_content",
          input: { path: "lib/app.js" },
          ok: false,
          errorCode: "not_found",
          durationMs: 90,
          outputBytes: 120,
          turn: 2,
        },
      ],
      ageHours: 52,
      errorCode: "model_error",
      errorMessage: "The model API returned an overloaded error twice.",
    },
    {
      key: "max-turns-sonnet",
      owner: "acme-internal",
      repo: "billing-service",
      prNumber: 61,
      repoPrivate: true,
      model: "claude-sonnet-5-5",
      engine: "agent-sdk",
      status: "capped",
      requests: Array.from({ length: 12 }, (_, i) =>
        u(1500 + i * 120, 260, 5000 + i * 2600, i === 0 ? 4200 : 600),
      ),
      latencyMs: 142_000,
      firstEventMs: 990,
      tools: [
        overview,
        diff(1),
        ...Array.from({ length: 8 }, (_, i) => file(`src/billing/module-${i + 1}.ts`, i + 2)),
      ],
      ageHours: 60,
      errorCode: "max_turns",
      errorMessage: "Stopped after 12 turns without a final answer.",
    },
    {
      key: "max-turns-haiku",
      owner: "demo-open",
      repo: "hello-world",
      prNumber: 9,
      repoPrivate: false,
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      status: "capped",
      requests: Array.from({ length: 12 }, (_, i) =>
        u(1200 + i * 90, 220, 4200 + i * 2100, i === 0 ? 3400 : 400),
      ),
      latencyMs: 96_000,
      firstEventMs: 560,
      tools: [overview, diff(1), file("README", 2, 300), file("index.html", 3)],
      ageHours: 70,
      errorCode: "max_turns",
      errorMessage: "Stopped after 12 turns without a final answer.",
    },
    {
      key: "large-pr-partial-haiku",
      owner: "demo-open",
      repo: "http-kit",
      prNumber: 5990,
      repoPrivate: false,
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      status: "succeeded",
      requests: [u(4200, 210, 0, 3000), u(1400, 420, 6500, 1700), u(1000, 1300, 9600, 700)],
      latencyMs: 41_200,
      firstEventMs: 690,
      repaired: true,
      partial: true,
      skippedFiles: ["package-lock.json", "dist/bundle.min.js", "docs/api-reference.md"],
      result: parse({
        summary:
          "Large refactor of the router. Reviewed the 60 highest-ranked files; lockfile and generated bundle were skipped. The new matcher lacks a test for trailing slashes.",
        riskScore: 44,
        comments: [
          {
            path: "lib/router/matcher.js",
            line: 88,
            severity: "major",
            category: "bug",
            title: "Trailing slash is not normalised",
            body: "`/users/` and `/users` now match different routes. Normalise the path before matching.",
          },
          {
            path: "test/router.js",
            line: 15,
            severity: "minor",
            category: "test",
            title: "Missing trailing-slash test",
            body: "Add a case for both forms of the same route.",
          },
        ],
      }),
      tools: [
        overview,
        diff(1, 30_000, true),
        diff(2, 28_000, true),
        file("lib/router/matcher.js", 3, 3800),
      ],
      ageHours: 90,
    },
  ];

  for (const s of specs) {
    GitSha.parse(s.headSha ?? seedSha(s.key, "head"));
    GitSha.parse(s.baseSha ?? seedSha(s.key, "base"));
  }
  return specs;
}

/** Cost in USD, priced per request with the one price table (ADR-023), as a 6-decimal string. */
export function specCostUsd(spec: SeedRunSpec): string {
  return computeCostUsd(spec.model, spec.requests).toFixed(6);
}

/** Run ids by handle, as stored in `review_runs.id`. */
export const SEED_RUN_IDS = Object.fromEntries(
  Object.entries(SEED_RUN_KEYS).map(([name, key]) => [name, seedUuid(`run:${key}`)]),
) as { [K in keyof typeof SEED_RUN_KEYS]: string };
