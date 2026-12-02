import { defineConfig, devices } from "@playwright/test";
import { E2E_LIMITS, e2eEnv } from "./e2e/support/env";

const env = e2eEnv();
const port = env.port + 1000;
const baseURL = `http://127.0.0.1:${port}`;

/** Public demo mode (PUBLIC_DEMO=1): the same build, one server, replay only. Run apart from the main suite. */
export default defineConfig({
  testDir: "./e2e-demo",
  globalSetup: "./e2e/global-setup.ts",
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "on-first-retry" },
  projects: [{ name: "demo", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm start --port ${port} --hostname 127.0.0.1`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PUBLIC_DEMO: "1",
      DATABASE_URL: env.dbUrl,
      DATABASE_URL_TEST: env.adminUrl,
      // Provider and GitHub settings that must be ignored in demo mode.
      REVIEW_ENGINE: "messages",
      GITHUB_ADAPTER: "octokit",
      ANTHROPIC_API_KEY_DEMO: "unused-in-demo",
      ...E2E_LIMITS,
      OTEL_CONSOLE_EXPORTER: "0",
      OTEL_EXPORTER_OTLP_ENDPOINT: "",
    },
  },
});
