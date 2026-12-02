import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDb } from "./client";

const url = process.env.DATABASE_URL_TEST;

describe.skipIf(!url)("demo read-only connection", () => {
  it("rejects a write but allows a read", async () => {
    const db = createDb(url!, true);
    await expect(db.execute(sql`select 1 as one`)).resolves.toBeDefined();
    // Postgres allows temp tables in a read-only transaction, so probe with a real table.
    const err = await db.execute(sql`create table demo_ro_probe (a int)`).catch((e: unknown) => e);
    expect(String((err as { cause?: unknown }).cause)).toMatch(/read-only/i);
  });

  it("is unchanged when read-only is off", async () => {
    const db = createDb(url!, false);
    await expect(db.execute(sql`select 2 as two`)).resolves.toBeDefined();
  });
});
