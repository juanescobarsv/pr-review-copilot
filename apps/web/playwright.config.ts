import { defineConfig, devices } from "@playwright/test";
import { E2E_LIMITS, E2E_POST_ALLOWLIST, e2eEnv } from "./e2e/support/env";

const env = e2eEnv();
const BUDGET = /@budget/;

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: env.baseURL, trace: "on-first-retry" },
  projects: [
    { name: "chromium", grepInvert: BUDGET, use: { ...devices["Desktop Chrome"] } },
    {
      // Tests tagged `@budget` (anything that reserves, spends or sets budget) run after the main
      // project, one at a time; the `budget` fixture also locks across workers. Tag a test or a
      // describe block, so one spec file can mix both kinds.
      name: "serial",
      grep: BUDGET,
      dependencies: ["chromium"],
      fullyParallel: false,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `pnpm start --port ${env.port} --hostname 127.0.0.1`,
    url: env.baseURL,
    // A reused server could point at another database; each checkout has its own port and database.
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // The e2e server always uses the replay engine and the fixture adapter: no network, no model key.
    env: {
      DATABASE_URL: env.dbUrl,
      DATABASE_URL_TEST: env.adminUrl,
      REVIEW_ENGINE: "replay",
      GITHUB_ADAPTER: "fixture",
      GITHUB_POST_ALLOWLIST: E2E_POST_ALLOWLIST,
      ...E2E_LIMITS,
      OTEL_CONSOLE_EXPORTER: "0",
      OTEL_EXPORTER_OTLP_ENDPOINT: "",
    },
  },
});
