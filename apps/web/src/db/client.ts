import { neon } from "@neondatabase/serverless";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { serverEnv } from "@/lib/env";
import * as schema from "./schema";

/** The surface both drivers share. No interactive transactions: see ADR-017. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function isNeonUrl(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "neon.tech" || host.endsWith(".neon.tech");
}

/** `neon-http` on Neon hosts, `node-postgres` for Docker Compose and CI (ADR-017). */
export function createDb(url: string): Db {
  if (isNeonUrl(url)) return drizzleNeon({ client: neon(url), schema });
  // An idle client can be terminated by the server (57P01); without a listener that crashes Node.
  const pool = new Pool({ connectionString: url });
  // Log the error code only: messages can echo the connection string.
  pool.on("error", (err: Error & { code?: string }) => {
    console.error(`db pool error (${err.code ?? "unknown"})`);
  });
  return drizzlePg(pool, { schema });
}

let cached: Db | undefined;

export function getDb(): Db {
  cached ??= createDb(serverEnv().DATABASE_URL);
  return cached;
}
