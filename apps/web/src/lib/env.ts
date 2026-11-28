import { EngineKind, Secret } from "@prc/shared";
import { z } from "zod";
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
    DAILY_RUN_LIMIT: z.coerce.number().int().positive().default(40),
    PER_RUN_CAP_USD: usdAmount(0.75),
    /** Unset means `agent-sdk` locally and in CI, `messages` on Vercel production (ADR-015). */
    REVIEW_ENGINE: EngineKind.optional(),
    GITHUB_ADAPTER: z.enum(["octokit", "fixture"]).default("octokit"),
    GITHUB_TOKEN: secretString.optional(),
    GITHUB_POST_ALLOWLIST: Allowlist,
    OTEL_EXPORTER_OTLP_ENDPOINT: z
      .string()
      .superRefine((v, ctx) => {
        const r = parseOtlpEndpoint(v);
        if (!r.ok) ctx.addIssue({ code: "custom", message: r.reason });
      })
      .optional(),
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
    if (env.REVIEW_ENGINE !== "replay" && !env.ANTHROPIC_API_KEY_DEMO) {
      ctx.addIssue({
        code: "custom",
        path: ["ANTHROPIC_API_KEY_DEMO"],
        message: "required unless REVIEW_ENGINE=replay",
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
