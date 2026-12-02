import { neon } from "@neondatabase/serverless";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { isPublicDemo } from "@/lib/demo/mode";
import { serverEnv } from "@/lib/env";
import * as schema from "./schema";

/** The surface both drivers share. No interactive transactions: see ADR-017. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function isNeonUrl(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "neon.tech" || host.endsWith(".neon.tech");
}

/** `neon-http` on Neon hosts, `node-postgres` for Docker Compose and CI (ADR-017). */
export function createDb(url: string, readOnly = isPublicDemo()): Db {
  if (isNeonUrl(url)) return drizzleNeon({ client: neon(url), schema });
  // An idle client can be terminated by the server (57P01); without a listener that crashes Node.
  // Demo mode: a second lock behind the read-only role (docs/publish-demo.md).
  const pool = new Pool({
    connectionString: url,
    ...(readOnly && { options: "-c default_transaction_read_only=on" }),
  });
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
