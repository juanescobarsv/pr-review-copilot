import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/runs/route";
import { DEMO_REPLAY_ONLY_MESSAGE, startDemoRun } from "./replay-run";
import { DEMO_LIMIT, clientKey, memoryLimiter, postgresLimiter } from "./rate-limit";

const SAMPLE_URL = "https://github.com/juanescobarsv/prc-sandbox/pull/7";

/** Every way this process could reach a provider, GitHub or the CLI. Any call fails the test. */
const attempts: string[] = [];
function blockNetwork() {
  const trap = (name: string) => () => {
    attempts.push(name);
    throw new Error(`network blocked: ${name}`);
  };
  vi.stubGlobal("fetch", trap("fetch"));
  vi.spyOn(http, "request").mockImplementation(trap("http.request"));
  vi.spyOn(https, "request").mockImplementation(trap("https.request"));
  vi.spyOn(net, "connect").mockImplementation(trap("net.connect"));
  vi.spyOn(childProcess, "spawn").mockImplementation(trap("spawn"));
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out += dec.decode(value);
  }
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost/api/runs", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...headers },
    }),
  );

beforeEach(() => {
  attempts.length = 0;
  blockNetwork();
  vi.stubEnv("PUBLIC_DEMO", "1");
  // The demo branch must not need a database, a model key or a token.
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("ANTHROPIC_API_KEY_DEMO", "");
  vi.stubEnv("GITHUB_TOKEN", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("demo replay run", () => {
  it("replays the recorded sample with no network, CLI, database or key", async () => {
    const res = await post({ sampleId: "coupon-redemption", mode: "recorded" });
    expect(res.status).toBe(200);
    const body = await drain(res.body!);
    expect(body).toContain("run.finished");
    expect(body).toContain('"source":"recorded"');
    expect(body).toContain('"costUsd":0');
    expect(attempts).toEqual([]);
  });

  it("serves the sample for its exact PR URL, even if the request says live and brings a key", async () => {
    const key = ["sk", "-ant-", "demo-test-key-123"].join("");
    const res = await post({ prUrl: SAMPLE_URL, mode: "live", keySource: "byo", byoKey: key });
    expect(res.status).toBe(200);
    const body = await drain(res.body!);
    expect(body).toContain('"engine":"replay"');
    expect(body).not.toContain(key);
    expect(attempts).toEqual([]);
  });

  it("answers an unknown PR with the replay-only message and calls nothing", async () => {
    const res = await post({ prUrl: "https://github.com/octocat/hello-world/pull/1" });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ code: "no_recording", message: DEMO_REPLAY_ONLY_MESSAGE });
    expect(attempts).toEqual([]);
  });

  it("startDemoRun refuses an unknown sample id", () => {
    const r = startDemoRun({
      sampleId: "nope",
      model: "claude-haiku-5-5",
      keySource: "server",
      mode: "recorded",
    });
    expect(r).toMatchObject({ ok: false, status: 422 });
  });

  it("leaks no env name or connection string in any refusal", async () => {
    const res = await post({ prUrl: "https://github.com/octocat/hello-world/pull/1" });
    const text = await res.text();
    for (const word of ["DATABASE_URL", "ANTHROPIC", "postgres", "stack", "GITHUB_TOKEN"]) {
      expect(text).not.toContain(word);
    }
  });

  it("limits a client per window with 429", async () => {
    const headers = { "x-real-ip": "203.0.113.9" };
    let last = 0;
    for (let i = 0; i < DEMO_LIMIT + 1; i++) {
      last = (await post({ prUrl: "https://github.com/octocat/hello-world/pull/1" }, headers))
        .status;
    }
    expect(last).toBe(429);
    const other = await post(
      { prUrl: "https://github.com/octocat/hello-world/pull/1" },
      { "x-real-ip": "203.0.113.10" },
    );
    expect(other.status).toBe(422);
  });
});

describe("rate limiters", () => {
  it("memory limiter allows the limit, then refuses, then resets after the window", async () => {
    let t = 0;
    const l = memoryLimiter(2, 1000, () => t);
    expect([await l.allow("a"), await l.allow("a"), await l.allow("a")]).toEqual([
      true,
      true,
      false,
    ]);
    expect(await l.allow("b")).toBe(true);
    t = 1000;
    expect(await l.allow("a")).toBe(true);
  });

  it("client key is a hash, not the address", () => {
    const k = clientKey(new Headers({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" }));
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    expect(k).not.toContain("198");
    expect(clientKey(new Headers({ "x-real-ip": "198.51.100.7" }))).toBe(k);
  });

  it("client key depends on a secret", () => {
    const h = new Headers({ "x-real-ip": "198.51.100.7" });
    expect(clientKey(h, "a")).not.toBe(clientKey(h, "b"));
    const plain = createHash("sha256").update("198.51.100.7").digest("hex");
    expect(plain.startsWith(clientKey(h))).toBe(false);
  });

  it("client key groups an IPv6 /64 and reads a mapped address as IPv4", () => {
    const key = (ip: string) => clientKey(new Headers({ "x-real-ip": ip }));
    expect(key("2001:db8:1:2::1")).toBe(key("2001:0DB8:1:2:ffff:0:0:9"));
    expect(key("2001:db8:1:2::1")).not.toBe(key("2001:db8:1:3::1"));
    expect(key("::ffff:203.0.113.9")).toBe(key("203.0.113.9"));
  });

  it("postgres limiter counts from the returned row and falls back on error", async () => {
    const rows = [{ count: 20 }, { count: 21 }];
    const db = { execute: vi.fn(async () => ({ rows: [rows.shift()] })) };
    const fallback = { allow: vi.fn(async () => false) };
    const l = postgresLimiter(db as never, fallback);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    expect(await l.allow("k")).toBe(true);
    expect(await l.allow("k")).toBe(false);
    const broken = postgresLimiter(
      { execute: vi.fn().mockRejectedValue(new Error("x")) } as never,
      fallback,
    );
    expect(await broken.allow("k")).toBe(false);
    expect(fallback.allow).toHaveBeenCalledTimes(1);
  });

  it("a failed cleanup does not let an over-limit client through", async () => {
    const fallback = { allow: vi.fn().mockResolvedValue(true) };
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ count: DEMO_LIMIT + 1 }] })
      .mockRejectedValueOnce(new Error("permission denied"));
    vi.spyOn(Math, "random").mockReturnValue(0);
    expect(await postgresLimiter({ execute } as never, fallback).allow("k")).toBe(false);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(fallback.allow).not.toHaveBeenCalled();
  });
});
