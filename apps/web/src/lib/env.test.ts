import { Secret } from "@prc/shared";
import { describe, expect, it } from "vitest";
import { serverEnv } from "./env";

const base = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  ANTHROPIC_API_KEY_DEMO: "x",
};

describe("serverEnv", () => {
  it("applies every default", () => {
    const env = serverEnv(base);
    expect(env).toMatchObject({
      DAILY_BUDGET_USD: 3,
      DAILY_RUN_LIMIT: 40,
      PER_RUN_CAP_USD: 0.75,
      REVIEW_ENGINE: "agent-sdk",
      GITHUB_ADAPTER: "octokit",
      GITHUB_POST_ALLOWLIST: [],
    });
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
  });

  it("defaults the engine to messages on Vercel production", () => {
    expect(serverEnv({ ...base, VERCEL_ENV: "production" }).REVIEW_ENGINE).toBe("messages");
    expect(serverEnv({ ...base, VERCEL_ENV: "preview" }).REVIEW_ENGINE).toBe("agent-sdk");
  });

  it("rejects replay in production but allows it elsewhere", () => {
    expect(() => serverEnv({ ...base, REVIEW_ENGINE: "replay", VERCEL_ENV: "production" })).toThrow(
      /REVIEW_ENGINE/,
    );
    expect(serverEnv({ ...base, REVIEW_ENGINE: "replay" }).REVIEW_ENGINE).toBe("replay");
  });

  it("does not require the Anthropic key for replay", () => {
    const env = serverEnv({ DATABASE_URL: base.DATABASE_URL, REVIEW_ENGINE: "replay" });
    expect(env.ANTHROPIC_API_KEY_DEMO).toBeUndefined();
    expect(() => serverEnv({ DATABASE_URL: base.DATABASE_URL })).toThrow(/ANTHROPIC_API_KEY_DEMO/);
  });

  it("does not require the Anthropic key in public demo mode", () => {
    const env = serverEnv({
      DATABASE_URL: base.DATABASE_URL,
      VERCEL_ENV: "production",
      PUBLIC_DEMO: "1",
    });
    expect(env.ANTHROPIC_API_KEY_DEMO).toBeUndefined();
    expect(() => serverEnv({ DATABASE_URL: base.DATABASE_URL, VERCEL_ENV: "production" })).toThrow(
      /ANTHROPIC_API_KEY_DEMO/,
    );
  });

  it("allows claude-cli without a key locally and refuses it on Vercel (ADR-050)", () => {
    const local = serverEnv({ DATABASE_URL: base.DATABASE_URL, REVIEW_ENGINE: "claude-cli" });
    expect(local.REVIEW_ENGINE).toBe("claude-cli");
    expect(local.ANTHROPIC_API_KEY_DEMO).toBeUndefined();
    for (const VERCEL_ENV of ["production", "preview", "development"]) {
      expect(() => serverEnv({ ...base, REVIEW_ENGINE: "claude-cli", VERCEL_ENV })).toThrow(
        /REVIEW_ENGINE/,
      );
    }
  });

  it("treats empty values as unset and GITHUB_TOKEN as optional", () => {
    const env = serverEnv({ ...base, GITHUB_TOKEN: "", GITHUB_POST_ALLOWLIST: "" });
    expect(env.GITHUB_TOKEN).toBeUndefined();
    const token = serverEnv({ ...base, GITHUB_TOKEN: "t" }).GITHUB_TOKEN;
    expect(token).toBeInstanceOf(Secret);
    expect(token?.reveal()).toBe("t");
  });

  it("parses the posting allowlist", () => {
    const env = serverEnv({ ...base, GITHUB_POST_ALLOWLIST: "Acme/Shop, me/sandbox" });
    expect(env.GITHUB_POST_ALLOWLIST).toEqual(["acme/shop", "me/sandbox"]);
    expect(() => serverEnv({ ...base, GITHUB_POST_ALLOWLIST: "nope" })).toThrow(
      /GITHUB_POST_ALLOWLIST/,
    );
  });

  it("wraps credentials in Secret and rejects non-printable or oversized ones", () => {
    const env = serverEnv(base);
    expect(env.ANTHROPIC_API_KEY_DEMO?.reveal()).toBe("x");
    expect(JSON.stringify(env)).not.toContain('"x"');
    expect(() => serverEnv({ ...base, GITHUB_TOKEN: "a b" })).toThrow(/GITHUB_TOKEN/);
    expect(() => serverEnv({ ...base, ANTHROPIC_API_KEY_DEMO: "k\nx" })).toThrow(/ANTHROPIC/);
    expect(() => serverEnv({ ...base, GITHUB_TOKEN: "a".repeat(257) })).toThrow(/GITHUB_TOKEN/);
  });

  it("bounds the budget values", () => {
    expect(() => serverEnv({ ...base, DAILY_BUDGET_USD: "1e2" })).toThrow(/DAILY_BUDGET_USD/);
    expect(() => serverEnv({ ...base, DAILY_BUDGET_USD: "0x10" })).toThrow(/DAILY_BUDGET_USD/);
    expect(() => serverEnv({ ...base, DAILY_BUDGET_USD: "101" })).toThrow(/DAILY_BUDGET_USD/);
    expect(() => serverEnv({ ...base, DAILY_BUDGET_USD: "0.5" })).toThrow(/PER_RUN_CAP_USD/);
    expect(
      serverEnv({ ...base, DAILY_BUDGET_USD: "5", PER_RUN_CAP_USD: "1.5" }).PER_RUN_CAP_USD,
    ).toBe(1.5);
  });

  it("restricts URL schemes", () => {
    expect(() => serverEnv({ ...base, DATABASE_URL: "http://localhost/db" })).toThrow(
      /DATABASE_URL/,
    );
    expect(serverEnv({ ...base, DATABASE_URL: "postgresql://u@h/db" }).DATABASE_URL).toBeDefined();
    expect(() => serverEnv({ ...base, DATABASE_URL_TEST: "mysql://u@h/db" })).toThrow(
      /DATABASE_URL_TEST/,
    );
  });

  it("ignores a malformed OTLP endpoint instead of throwing", () => {
    for (const bad of [
      "file:///etc/passwd",
      "not a url",
      "http://otel.example.com",
      "https://user:pw@otel.example.com",
    ]) {
      expect(
        serverEnv({ ...base, OTEL_EXPORTER_OTLP_ENDPOINT: bad }).OTEL_EXPORTER_OTLP_ENDPOINT,
      ).toBe(undefined);
    }
    expect(
      serverEnv({ ...base, OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.example.com" })
        .OTEL_EXPORTER_OTLP_ENDPOINT,
    ).toBe("https://otel.example.com");
    expect(
      serverEnv({ ...base, OTEL_EXPORTER_OTLP_ENDPOINT: "http://localhost:4318" })
        .OTEL_EXPORTER_OTLP_ENDPOINT,
    ).toBe("http://localhost:4318");
  });

  it("accepts DAILY_RUN_LIMIT only as a bounded decimal integer", () => {
    expect(serverEnv({ ...base, DAILY_RUN_LIMIT: "1" }).DAILY_RUN_LIMIT).toBe(1);
    expect(serverEnv({ ...base, DAILY_RUN_LIMIT: "1000" }).DAILY_RUN_LIMIT).toBe(1000);
    for (const bad of ["0", "1001", "-5", "1e2", "0x10", "4.5", " 5", "1_0", "99999", "abc"]) {
      expect(() => serverEnv({ ...base, DAILY_RUN_LIMIT: bad })).toThrow(/DAILY_RUN_LIMIT/);
    }
  });

  it("rejects dot segments in the allowlist", () => {
    expect(() => serverEnv({ ...base, GITHUB_POST_ALLOWLIST: "../x" })).toThrow(/ALLOWLIST/);
    expect(() => serverEnv({ ...base, GITHUB_POST_ALLOWLIST: "a/.." })).toThrow(/ALLOWLIST/);
  });

  it("reports invalid keys by name only", () => {
    expect(() => serverEnv({})).toThrow(/DATABASE_URL/);
    expect(() => serverEnv({ ...base, DATABASE_URL: "super-secret-not-a-url" })).toThrow(
      /^(?!.*super-secret)/,
    );
  });
});
