import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { describe, it } from "vitest";
import * as schema from "./schema";

const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

export type TestDb = ReturnType<typeof drizzle<typeof schema>>;

const testUrl = () => process.env.DATABASE_URL_TEST || undefined;

/**
 * Database suites run when `DATABASE_URL_TEST` is set, skip locally without it
 * and fail in CI (`CI` set) so a missing service container is never silent.
 */
export const describeDb: typeof describe = ((name: string, fn: () => void) => {
  if (testUrl()) return describe(name, fn);
  if (process.env.CI) {
    return describe(name, () => {
      it("requires DATABASE_URL_TEST in CI", () => {
        throw new Error("DATABASE_URL_TEST is not set");
      });
    });
  }
  return describe.skip(name, fn);
}) as typeof describe;

/**
 * A pool whose errors never go unhandled: Postgres may terminate backends (57P01) while a pool is
 * winding down, and an `error` event with no listener would crash the test process.
 */
export function quietPool(connectionString: string, max: number): Pool {
  const pool = new Pool({ connectionString, max });
  pool.on("error", () => {});
  pool.on("connect", (client) => client.on("error", () => {}));
  return pool;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits (bounded) until no session other than ours is connected to `name`. */
async function waitForNoSessions(admin: Pool, name: string): Promise<void> {
  for (let i = 0; i < 50; i++) {
    const { rows } = await admin.query<{ n: string }>(
      "select count(*)::text as n from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
      [name],
    );
    if (rows[0]?.n === "0") return;
    await sleep(20);
  }
}

/**
 * Creates a uniquely named database, migrates it, runs `fn` and drops the database. Every pool
 * opened here is ended and drained before the drop, so teardown never terminates a live client.
 * Pass any extra pool you create from `url` to `track` so it is ended first too.
 */
export async function withTestDb<T>(
  fn: (db: TestDb, url: string, track: (pool: Pool) => Pool) => Promise<T>,
): Promise<T> {
  const base = testUrl();
  if (!base) throw new Error("DATABASE_URL_TEST is not set");
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new Error("DATABASE_URL_TEST is not a valid URL");
  }
  const name = `prc_test_${randomBytes(6).toString("hex")}`;
  const admin = quietPool(base, 1);
  const pools: Pool[] = [];
  const track = (p: Pool): Pool => {
    p.on("error", () => {});
    pools.push(p);
    return p;
  };
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    url.pathname = `/${name}`;
    const pool = track(quietPool(url.toString(), 4));
    const db = drizzle(pool, { schema });
    try {
      await migrate(db, { migrationsFolder: MIGRATIONS });
      return await fn(db, url.toString(), track);
    } finally {
      await Promise.allSettled(pools.map((p) => (p.ended ? undefined : p.end())));
      await waitForNoSessions(admin, name);
      // FORCE stays as a last resort for sessions that outlive the bounded wait.
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    }
  } finally {
    await admin.end();
  }
}
