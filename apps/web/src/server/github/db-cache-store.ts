import { and, eq, lt, sql } from "drizzle-orm";
import type { GitHubCacheStore } from "@prc/mcp-server/github";
import type { Db } from "@/db/client";
import { githubCache } from "@/db/schema";

/**
 * `github_cache` as a `GitHubCacheStore`. Rows hold private-repo content, so only `cachedPort`
 * reads them, and only after its access check. One atomic statement per call (ADR-017).
 */
export function createDbCacheStore(db: Db): GitHubCacheStore {
  return {
    async get(owner, repo, headSha, key) {
      const rows = await db
        .select({ value: githubCache.value, fetchedAt: githubCache.fetchedAt })
        .from(githubCache)
        .where(
          and(
            eq(githubCache.owner, owner),
            eq(githubCache.repo, repo),
            eq(githubCache.headSha, headSha),
            eq(githubCache.key, key),
          ),
        )
        .limit(1);
      return rows[0];
    },
    async set(owner, repo, headSha, key, value) {
      await db
        .insert(githubCache)
        .values({ owner, repo, headSha, key, value })
        .onConflictDoUpdate({
          target: [githubCache.owner, githubCache.repo, githubCache.headSha, githubCache.key],
          set: { value, fetchedAt: sql`now()` },
        });
      // Opportunistic cleanup, one statement: all rows past the longest TTL are dead.
      await db
        .delete(githubCache)
        .where(lt(githubCache.fetchedAt, sql`now() - interval '24 hours'`));
    },
  };
}
