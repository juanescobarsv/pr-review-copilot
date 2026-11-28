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

/** Creates a uniquely named database, migrates it, runs `fn` and drops the database. */
export async function withTestDb<T>(fn: (db: TestDb, url: string) => Promise<T>): Promise<T> {
  const base = testUrl();
  if (!base) throw new Error("DATABASE_URL_TEST is not set");
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new Error("DATABASE_URL_TEST is not a valid URL");
  }
  const name = `prc_test_${randomBytes(6).toString("hex")}`;
  const admin = new Pool({ connectionString: base, max: 1 });
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    url.pathname = `/${name}`;
    const pool = new Pool({ connectionString: url.toString(), max: 4 });
    try {
      const db = drizzle(pool, { schema });
      await migrate(db, { migrationsFolder: MIGRATIONS });
      return await fn(db, url.toString());
    } finally {
      await pool.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    }
  } finally {
    await admin.end();
  }
}
