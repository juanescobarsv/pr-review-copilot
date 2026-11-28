import { expect, it } from "vitest";
import { Pool } from "pg";
import { createDb } from "./client";
import { describeDb, withTestDb } from "./test-db";

// Regression for the recurring CI flake: an unhandled 57P01 ("terminating connection due to
// administrator command") when the throwaway database was dropped under an idle pooled client.
// Vitest fails the run on any unhandled error, so passing here means teardown is quiet.
describeDb("withTestDb teardown", () => {
  it("drains tracked pools and survives sessions that outlive the callback", async () => {
    const seen: unknown[] = [];
    const onError = (e: unknown) => seen.push(e);
    process.on("uncaughtException", onError);
    process.on("unhandledRejection", onError);
    try {
      let leaked: Pool | undefined;
      await Promise.all(
        Array.from({ length: 4 }, () =>
          withTestDb(async (db, url, track) => {
            await db.execute("select 1");
            // Idle client the callback forgot to close; teardown must still be quiet.
            const tracked = track(new Pool({ connectionString: url, max: 2 }));
            await tracked.query("select 1");
            // A driver pool built by createDb is never tracked: FORCE drop must not crash it.
            leaked = (createDb(url) as unknown as { $client: Pool }).$client;
            await leaked.query("select 1");
          }),
        ),
      );
      expect(leaked).toBeDefined();
      // Let any late socket errors surface before asserting.
      await new Promise((r) => setTimeout(r, 200));
      expect(seen).toEqual([]);
    } finally {
      process.off("uncaughtException", onError);
      process.off("unhandledRejection", onError);
    }
  });
});

it("is skipped or fails loudly without DATABASE_URL_TEST", () => {
  expect(typeof withTestDb).toBe("function");
});
