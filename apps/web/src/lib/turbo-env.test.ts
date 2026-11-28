import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

interface TurboTask {
  env?: string[];
  passThroughEnv?: string[];
}
const turbo = JSON.parse(read("turbo.json")) as { tasks: Record<string, TurboTask> };
const declared = (task: string) =>
  new Set([...(turbo.tasks[task]?.env ?? []), ...(turbo.tasks[task]?.passThroughEnv ?? [])]);

/** Every `KEY=` line of `.env.example` is a variable the app, tests or evals may read. */
const exampleVars = read(".env.example")
  .split("\n")
  .map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1])
  .filter((v): v is string => v !== undefined);

describe("turbo.json environment", () => {
  it("lists variables from .env.example", () => {
    expect(exampleVars).toContain("REVIEW_ENGINE");
    expect(exampleVars).toContain("DATABASE_URL_TEST");
  });

  // Turbo strict mode drops undeclared variables, which silently turned `REVIEW_ENGINE=replay` off in CI.
  it.each(["test", "test:e2e"])("%s sees every .env.example variable plus CI", (task) => {
    const vars = declared(task);
    for (const v of [...exampleVars, "CI"]) expect(vars, `${task}: ${v}`).toContain(v);
  });

  it("build sees every variable except the test-only database", () => {
    const vars = declared("build");
    for (const v of exampleVars.filter((e) => e !== "DATABASE_URL_TEST")) {
      expect(vars, `build: ${v}`).toContain(v);
    }
  });

  // The root `evals` scripts call `pnpm --filter @prc/evals` directly (env comes from the shell), so
  // there is deliberately no turbo `evals` task.
  it("has no unused evals task", () => {
    expect(turbo.tasks).not.toHaveProperty("evals");
  });

  it("never hashes a secret or a connection string into the cache key", () => {
    for (const task of Object.keys(turbo.tasks)) {
      const env = turbo.tasks[task]?.env ?? [];
      for (const v of [
        "ANTHROPIC_API_KEY_DEMO",
        "GITHUB_TOKEN",
        "DATABASE_URL",
        "DATABASE_URL_TEST",
      ]) {
        expect(env, `${task}: ${v}`).not.toContain(v);
      }
    }
  });
});
