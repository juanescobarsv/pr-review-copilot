import { describe, expect, it } from "vitest";
import { serverEnv } from "./env";

describe("serverEnv", () => {
  it("parses a valid environment and applies defaults", () => {
    const env = serverEnv({
      DATABASE_URL: "postgres://u:p@localhost:5432/db",
      ANTHROPIC_API_KEY_DEMO: "x",
    });
    expect(env.DAILY_BUDGET_USD).toBe(3);
  });

  it("reports missing keys by name only", () => {
    expect(() => serverEnv({})).toThrow(/DATABASE_URL/);
  });
});
