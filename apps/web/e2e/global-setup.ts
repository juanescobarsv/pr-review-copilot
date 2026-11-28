import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { seedDatabase } from "../src/db/seed";
import * as schema from "../src/db/schema";
import { e2eEnv } from "./support/env";

const MIGRATIONS = resolve(__dirname, "../drizzle");

/** A pool that survives the server terminating idle backends. */
function pool(connectionString: string): Pool {
  const p = new Pool({ connectionString, max: 2 });
  p.on("error", () => {});
  return p;
}

/**
 * Creates the per-checkout e2e database when missing, migrates it, clears the budget counter and
 * re-seeds. The database is kept between runs so a reused dev server keeps working; the seed is
 * idempotent.
 */
export default async function globalSetup(): Promise<void> {
  const env = e2eEnv();
  const admin = pool(env.adminUrl);
  try {
    const { rowCount } = await admin.query("select 1 from pg_database where datname = $1", [
      env.dbName,
    ]);
    if (!rowCount) await admin.query(`CREATE DATABASE ${env.dbName}`);
  } finally {
    await admin.end();
  }

  const p = pool(env.dbUrl);
  try {
    const db = drizzle(p, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS });
    await db.delete(schema.dailyBudget);
    await seedDatabase(db);
  } finally {
    await p.end();
  }
}
