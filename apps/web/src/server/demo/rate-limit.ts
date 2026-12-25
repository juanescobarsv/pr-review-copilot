import { createHmac, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { createDb, type Db } from "@/db/client";
import { clientNetwork } from "./client-network";

export const DEMO_LIMIT = 20;
export const DEMO_WINDOW_SECONDS = 600;

export interface RateLimiter {
  /** True when this request is within the client's limit. Counts the request. */
  allow(clientKey: string): Promise<boolean>;
}

const processSecret = randomBytes(32).toString("hex");

/**
 * A keyed hash, which cannot be matched to an address without the secret. Stored counters need a
 * secret that every instance shares: the counter connection string. Without one, counters live in
 * memory and a random secret per process is enough.
 */
export function clientKey(
  headers: Headers,
  secret: string = process.env.DEMO_RATELIMIT_DATABASE_URL || processSecret,
): string {
  const ip =
    headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  return createHmac("sha256", secret).update(clientNetwork(ip)).digest("hex").slice(0, 32);
}

/** Per-instance fallback: a serverless deploy gets best-effort limits when no counter DB is set. */
export function memoryLimiter(
  limit = DEMO_LIMIT,
  windowMs = DEMO_WINDOW_SECONDS * 1000,
  now = Date.now,
): RateLimiter {
  const hits = new Map<string, { start: number; count: number }>();
  return {
    async allow(key) {
      const t = now();
      if (hits.size > 5000) {
        for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
        if (hits.size > 5000) hits.clear();
      }
      const cur = hits.get(key);
      if (!cur || t - cur.start >= windowMs) {
        hits.set(key, { start: t, count: 1 });
        return true;
      }
      cur.count++;
      return cur.count <= limit;
    },
  };
}

interface CounterRow {
  count: number;
}

/**
 * Postgres counter on a connection whose role may touch only `demo_rate_limit` (docs/publish-demo.md);
 * the main demo connection stays read-only. A database error falls back to the memory limiter.
 */
export function postgresLimiter(db: Db, fallback: RateLimiter, limit = DEMO_LIMIT): RateLimiter {
  return {
    async allow(key) {
      try {
        const res = (await db.execute(sql`
          insert into demo_rate_limit (key, window_start, count)
          values (${key},
                  to_timestamp(floor(extract(epoch from now()) / ${DEMO_WINDOW_SECONDS}) * ${DEMO_WINDOW_SECONDS}),
                  1)
          on conflict (key, window_start) do update set count = demo_rate_limit.count + 1
          returning count`)) as unknown as { rows: CounterRow[] };
        const count = Number(res.rows[0]?.count);
        if (Number.isNaN(count)) return fallback.allow(key);
        if (Math.random() < 0.02) {
          // Housekeeping only: a failure must not replace the count with the fallback's answer.
          await db
            .execute(
              sql`delete from demo_rate_limit where window_start < now() - interval '1 hour'`,
            )
            .catch(() => undefined);
        }
        return count <= limit;
      } catch {
        return fallback.allow(key);
      }
    },
  };
}

let shared: RateLimiter | undefined;

export function demoRateLimiter(
  env: Record<string, string | undefined> = process.env,
): RateLimiter {
  if (shared) return shared;
  const memory = memoryLimiter();
  const url = env.DEMO_RATELIMIT_DATABASE_URL;
  shared = url ? postgresLimiter(createDb(url, false), memory) : memory;
  return shared;
}
