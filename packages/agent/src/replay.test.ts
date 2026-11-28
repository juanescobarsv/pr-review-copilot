import { describe, expect, it } from "vitest";
import type { RunEvent } from "@prc/shared";
import { ReplayEngine } from "./replay.js";
import {
  CONTRACT_KEY,
  contractInput,
  engineContract,
  failingGitHubPort,
} from "./testing/contract.js";
import { ZERO_USAGE } from "./usage.js";
import { sampleRecording } from "./testing/fixtures.js";

const deps = { github: failingGitHubPort() };

async function collect(engine: ReplayEngine, signal?: AbortSignal): Promise<RunEvent[]> {
  const out: RunEvent[] = [];
  for await (const e of engine.run(contractInput(signal ? { signal } : {}), deps)) out.push(e);
  return out;
}

engineContract("replay", () => new ReplayEngine(sampleRecording()));

describe("ReplayEngine", () => {
  it("replays the recorded events in order", async () => {
    const rec = sampleRecording();
    expect(await collect(new ReplayEngine(rec))).toEqual(rec.events);
  });

  it("speed 0 does not delay", async () => {
    const started = Date.now();
    await collect(new ReplayEngine(sampleRecording(), { speed: 0 }));
    expect(Date.now() - started).toBeLessThan(150);
  });

  it("speed > 0 waits for the recorded gaps", async () => {
    const started = Date.now();
    await collect(new ReplayEngine(sampleRecording(), { speed: 10 })); // 500 ms / 10
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(40);
    expect(elapsed).toBeLessThan(1000);
  });

  it("rejects an invalid speed", () => {
    expect(() => new ReplayEngine(sampleRecording(), { speed: -1 })).toThrow(RangeError);
    expect(() => new ReplayEngine(sampleRecording(), { speed: NaN })).toThrow(RangeError);
  });

  it("aborts mid-wait with a cancelled run.finished carrying cumulative usage", async () => {
    const controller = new AbortController();
    const engine = new ReplayEngine(sampleRecording(), { speed: 0.1 }); // slowest allowed
    const events: RunEvent[] = [];
    const started = Date.now();
    const pending = (async () => {
      for await (const e of engine.run(contractInput({ signal: controller.signal }), deps)) {
        events.push(e);
      }
    })();
    setTimeout(() => controller.abort(), 20);
    await pending;
    expect(Date.now() - started).toBeLessThan(2000);
    const last = events[events.length - 1];
    expect(last).toMatchObject({ type: "run.finished", status: "cancelled", errorCode: "aborted" });
    expect(events.filter((e) => e.type === "run.finished")).toHaveLength(1);
  });

  it("reports usage seen before the abort", async () => {
    const controller = new AbortController();
    const events: RunEvent[] = [];
    for await (const e of new ReplayEngine(sampleRecording()).run(
      contractInput({ signal: controller.signal }),
      deps,
    )) {
      events.push(e);
      if (e.type === "usage") controller.abort();
    }
    expect(events[events.length - 1]).toMatchObject({
      status: "cancelled",
      turns: 1,
      usage: { inputTokens: 1200, cacheReadTokens: 800 },
      costUsd: 0.0004,
    });
  });

  it("accepts a resolver that receives only pr, headSha, model and sampleId", async () => {
    const rec = sampleRecording();
    let seen: unknown;
    const engine = new ReplayEngine(
      (request) => {
        seen = request;
        return rec;
      },
      { sampleId: "unit-sample" },
    );
    expect((await collect(engine)).at(-1)).toMatchObject({ status: "succeeded" });
    expect(Object.keys(seen as object).sort()).toEqual(["headSha", "model", "pr", "sampleId"]);
    expect(JSON.stringify(seen)).not.toContain(CONTRACT_KEY);
  });

  it("turns a rejected resolver promise into the fixed failed event", async () => {
    const events = await collect(new ReplayEngine(() => Promise.reject(new Error(CONTRACT_KEY))));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ errorCode: "internal", errorMessage: "Replay failed." });
  });

  it("rejects an unsafe sampleId and accepts an async resolver", async () => {
    expect(() => new ReplayEngine(sampleRecording(), { sampleId: "../x" })).toThrow();
    const rec = sampleRecording();
    const events = await collect(new ReplayEngine(() => Promise.resolve(rec)));
    expect(events.at(-1)).toMatchObject({ status: "succeeded" });
  });

  it("fails with engine_unavailable when the resolver has no recording", async () => {
    for (const none of [null, undefined]) {
      const events = await collect(new ReplayEngine(() => none));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ status: "failed", errorCode: "engine_unavailable" });
    }
  });

  it("fails with internal and a fixed message for an invalid recording", async () => {
    const bad = { ...sampleRecording(), events: sampleRecording().events.slice(0, -1) };
    const events = await collect(new ReplayEngine(bad));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      status: "failed",
      errorCode: "internal",
      errorMessage: "The recording is invalid.",
    });
  });

  it.each([
    ["an Error carrying the key", new Error(`boom ${CONTRACT_KEY} /var/task/x.json`)],
    ["an Error with a non-string message", Object.assign(new Error("x"), { message: 42 })],
    ["a thrown string", "plain string"],
    ["a thrown null", null],
    ["a thrown object", { message: { nested: true } }],
  ])("never throws and never copies error text (%s)", async (_label, thrown) => {
    const events = await collect(
      new ReplayEngine(() => {
        throw thrown;
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      status: "failed",
      errorCode: "internal",
      errorMessage: "Replay failed.",
    });
    expect(JSON.stringify(events)).not.toContain(CONTRACT_KEY);
  });

  it("ends as timed_out when limits.timeoutMs elapses mid-replay", async () => {
    const events: RunEvent[] = [];
    const input = contractInput({ limits: { maxTurns: 12, maxCostUsd: 0.75, timeoutMs: 30 } });
    for await (const e of new ReplayEngine(sampleRecording(), { speed: 1 }).run(input, deps)) {
      events.push(e);
    }
    expect(events.at(-1)).toMatchObject({ status: "timed_out", errorCode: "timeout" });
    expect(events.filter((e) => e.type === "run.finished")).toHaveLength(1);
  });

  it("clamps speed to a sane range", async () => {
    const started = Date.now();
    // 500 ms of recording at speed 1e9 would be instant if unclamped; clamped to 100x it is >= 4 ms
    await collect(new ReplayEngine(sampleRecording(), { speed: 1e9 }));
    expect(Date.now() - started).toBeLessThan(500);
    const slowStart = Date.now();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    await collect(new ReplayEngine(sampleRecording(), { speed: 1e-9 }), controller.signal);
    expect(Date.now() - slowStart).toBeLessThan(500);
  });

  it("yields copies: mutating an event does not affect the next run", async () => {
    const rec = sampleRecording();
    const engine = new ReplayEngine(rec);
    for (const e of await collect(engine)) {
      if (e.type === "tool.started") e.input["x"] = 1;
      if (e.type === "run.finished") e.usage.inputTokens += 5000;
    }
    const again = await collect(engine);
    expect(again).toEqual(rec.events);
    expect(Object.isFrozen(ZERO_USAGE)).toBe(true);
  });

  it("emits a non-shared usage object on abort", async () => {
    const controller = new AbortController();
    controller.abort();
    const [e] = await collect(new ReplayEngine(sampleRecording()), controller.signal);
    expect(e).toMatchObject({ status: "cancelled", usage: ZERO_USAGE });
    if (e?.type === "run.finished") expect(e.usage).not.toBe(ZERO_USAGE);
  });

  it("does not use the API key or the GitHub port", async () => {
    const throwingKey = {
      reveal() {
        throw new Error("key must not be read");
      },
    } as never;
    const events: RunEvent[] = [];
    for await (const e of new ReplayEngine(sampleRecording()).run(
      contractInput({ apiKey: throwingKey }),
      deps,
    )) {
      events.push(e);
    }
    expect(events[events.length - 1]).toMatchObject({ status: "succeeded" });
  });
});
