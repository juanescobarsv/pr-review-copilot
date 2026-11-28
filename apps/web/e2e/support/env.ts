import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { DEFAULT_FIXTURE_REPO } from "@prc/mcp-server/github/fs";

/** Allowlist of the e2e server: exactly the fixture repo (docs/plan.md T08). */
export const E2E_POST_ALLOWLIST = `${DEFAULT_FIXTURE_REPO.owner}/${DEFAULT_FIXTURE_REPO.repo}`;

/**
 * Budget limits of the e2e server, fixed here so "budget exhausted" never depends on the
 * developer's shell. `exhaustBudget()` in `db.ts` uses the same numbers.
 */
export const E2E_LIMITS = {
  DAILY_BUDGET_USD: "3",
  DAILY_RUN_LIMIT: "40",
  PER_RUN_CAP_USD: "0.75",
} as const;

export interface E2eEnv {
  /** Stable per-checkout key: two worktrees never share a database or a port. */
  key: string;
  port: number;
  baseURL: string;
  dbName: string;
  /** Server that hosts the e2e database (from `DATABASE_URL_TEST`). */
  adminUrl: string;
  /** Connection string of the e2e database. */
  dbUrl: string;
}

/**
 * Port and database name derive from the `apps/web` path, so parallel worktrees (and CI, which has
 * one checkout) never collide. `DATABASE_URL_TEST` names the Postgres server, never a database
 * the suite writes to: the suite creates and owns `prc_e2e_<key>`. The server binds 127.0.0.1 only.
 */
export function e2eEnv(source: NodeJS.ProcessEnv = process.env): E2eEnv {
  const admin = source.DATABASE_URL_TEST;
  if (!admin)
    throw new Error("DATABASE_URL_TEST is not set (it names the Postgres server for e2e)");
  let url: URL;
  try {
    url = new URL(admin);
  } catch {
    throw new Error("DATABASE_URL_TEST is not a valid URL");
  }
  const hash = createHash("sha1").update(resolve(__dirname, "../..")).digest("hex");
  const key = hash.slice(0, 10);
  const port = 3100 + (parseInt(hash.slice(0, 6), 16) % 900);
  const dbName = `prc_e2e_${key}`;
  const dbUrl = new URL(url);
  dbUrl.pathname = `/${dbName}`;
  return {
    key,
    port,
    baseURL: `http://127.0.0.1:${port}`,
    dbName,
    adminUrl: admin,
    dbUrl: dbUrl.toString(),
  };
}
