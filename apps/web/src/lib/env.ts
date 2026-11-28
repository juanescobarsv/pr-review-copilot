import { z } from "zod";

/** Server-side environment, validated once at first use. Never import from client components. */
const ServerEnv = z.object({
  DATABASE_URL: z.url(),
  ANTHROPIC_API_KEY_DEMO: z.string().min(1),
  DAILY_BUDGET_USD: z.coerce.number().positive().default(3),
});
export type ServerEnv = z.infer<typeof ServerEnv>;

let cached: ServerEnv | undefined;

export function serverEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  if (source === process.env && cached) return cached;
  const parsed = ServerEnv.safeParse(source);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid server environment: ${keys}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}
