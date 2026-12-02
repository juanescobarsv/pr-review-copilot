import { EngineKind, Secret } from "@prc/shared";
import { z } from "zod";
import { isPublicDemo } from "./demo/mode";
import { parseOtlpEndpoint } from "./otlp";

const pgUrl = z.url({ protocol: /^postgres(ql)?$/ });
/** Credentials are printable ASCII only: no whitespace or control characters can reach a header. */
const secretString = z
  .string()
  .max(256)
  .regex(/^[\x21-\x7E]+$/, "must be printable ASCII without spaces");
/** Plain decimal USD amount (no exponent, hex or sign), at most 100. */
const usdAmount = (def: number) =>
  z
    .string()
    .regex(/^\d+(\.\d+)?$/, "must be a plain decimal")
    .transform(Number)
    .pipe(z.number().positive().max(100))
    .default(def);

/** Decimal integer of 1 to 4 digits in 1..1000: no exponent, hex, sign or whitespace (no `z.coerce`). */
const runLimit = (def: number) =>
  z
    .string()
    .regex(/^\d{1,4}$/, "must be a decimal integer")
    .transform(Number)
    .pipe(z.number().int().min(1).max(1000))
    .default(def);

/** Comma-separated `owner/repo` list; empty by default (posting is disabled until allowlisted). */
const Allowlist = z
  .string()
  .default("")
  .transform((raw) =>
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )
  .pipe(
    z.array(
      z
        .string()
        .regex(/^[\w.-]+\/[\w.-]+$/, "expected owner/repo")
        .refine((e) => e.split("/").every((p) => p !== "." && p !== ".."), "invalid segment"),
    ),
  );

/** Server-side environment (architecture section 7), validated once at first use. Never import from client components. */
const ServerEnv = z
  .object({
    DATABASE_URL: pgUrl,
    DATABASE_URL_TEST: pgUrl.optional(),
    ANTHROPIC_API_KEY_DEMO: secretString.optional(),
    DAILY_BUDGET_USD: usdAmount(3),
    DAILY_RUN_LIMIT: runLimit(40),
    PER_RUN_CAP_USD: usdAmount(0.75),
    /** Unset means `agent-sdk` locally and in CI, `messages` on Vercel production (ADR-015). */
    REVIEW_ENGINE: EngineKind.optional(),
    GITHUB_ADAPTER: z.enum(["octokit", "fixture"]).default("octokit"),
    GITHUB_TOKEN: secretString.optional(),
    GITHUB_POST_ALLOWLIST: Allowlist,
    /** A malformed endpoint is ignored, not fatal: tracing disables OTLP with a fixed warning. */
    OTEL_EXPORTER_OTLP_ENDPOINT: z
      .string()
      .transform((v) => (parseOtlpEndpoint(v).ok ? v : undefined))
      .optional(),
    PUBLIC_DEMO: z.string().optional(),
    VERCEL_ENV: z.enum(["production", "preview", "development"]).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.VERCEL_ENV === "production" && env.REVIEW_ENGINE === "replay") {
      ctx.addIssue({
        code: "custom",
        path: ["REVIEW_ENGINE"],
        message: "replay is not allowed in production",
      });
    }
    if (env.PER_RUN_CAP_USD > env.DAILY_BUDGET_USD) {
      ctx.addIssue({
        code: "custom",
        path: ["PER_RUN_CAP_USD"],
        message: "must not exceed DAILY_BUDGET_USD",
      });
    }
    // The subscription CLI exists only on a developer machine, never on Vercel (ADR-050).
    if (env.VERCEL_ENV !== undefined && env.REVIEW_ENGINE === "claude-cli") {
      ctx.addIssue({
        code: "custom",
        path: ["REVIEW_ENGINE"],
        message: "claude-cli is local only",
      });
    }
    // Public demo mode replays recordings and never calls the provider, so it needs no key.
    const keyless =
      env.REVIEW_ENGINE === "replay" ||
      env.REVIEW_ENGINE === "claude-cli" ||
      isPublicDemo({ PUBLIC_DEMO: env.PUBLIC_DEMO });
    if (!keyless && !env.ANTHROPIC_API_KEY_DEMO) {
      ctx.addIssue({
        code: "custom",
        path: ["ANTHROPIC_API_KEY_DEMO"],
        message: "required unless REVIEW_ENGINE is replay or claude-cli",
      });
    }
  })
  .transform((env) => ({
    ...env,
    ANTHROPIC_API_KEY_DEMO: env.ANTHROPIC_API_KEY_DEMO
      ? new Secret(env.ANTHROPIC_API_KEY_DEMO)
      : undefined,
    GITHUB_TOKEN: env.GITHUB_TOKEN ? new Secret(env.GITHUB_TOKEN) : undefined,
    REVIEW_ENGINE:
      env.REVIEW_ENGINE ?? (env.VERCEL_ENV === "production" ? "messages" : "agent-sdk"),
  }));
export type ServerEnv = z.output<typeof ServerEnv>;

let cached: ServerEnv | undefined;

export function serverEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  if (source === process.env && cached) return cached;
  // `KEY=` lines in .env files mean "unset".
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ""));
  const parsed = ServerEnv.safeParse(cleaned);
  if (!parsed.success) {
    // Names only: values may be secrets.
    const keys = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new Error(`Invalid server environment: ${keys}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}
