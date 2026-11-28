import { describe, expect, it } from "vitest";
import type { RunEvent } from "@prc/shared";
import { createEngine } from "./factory.js";
import { ReplayEngine } from "./replay.js";
import {
  CONTRACT_KEY,
  contractInput,
  engineContract,
  expectNoKey,
  formatLogArgs,
  failingGitHubPort,
} from "./testing/contract.js";
import { sampleRecording } from "./testing/fixtures.js";

const deps = { github: failingGitHubPort() };

async function collect(kind: "agent-sdk" | "messages" | "replay"): Promise<RunEvent[]> {
  const out: RunEvent[] = [];
  for await (const e of createEngine(kind).run(contractInput(), deps)) out.push(e);
  return out;
}

engineContract("agent-sdk stub", () => createEngine("agent-sdk"));
engineContract("messages stub", () => createEngine("messages"));
engineContract("factory replay", () => createEngine("replay", { recording: sampleRecording() }));

describe("createEngine", () => {
  it("returns an engine of the requested kind", () => {
    expect(createEngine("agent-sdk").kind).toBe("agent-sdk");
    expect(createEngine("messages").kind).toBe("messages");
    expect(createEngine("replay").kind).toBe("replay");
    expect(createEngine("replay", { recording: sampleRecording() })).toBeInstanceOf(ReplayEngine);
  });

  it.each(["agent-sdk", "messages"] as const)(
    "the %s stub yields exactly one failed engine_unavailable run.finished",
    async (kind) => {
      const events = await collect(kind);
      expect(events).toHaveLength(1);
      const [e] = events;
      expect(e).toMatchObject({
        type: "run.finished",
        status: "failed",
        errorCode: "engine_unavailable",
        turns: 0,
        costUsd: 0,
      });
      if (e?.type === "run.finished") {
        expect(e.errorMessage?.length).toBeLessThanOrEqual(1000);
      }
    },
  );

  it("replay without a recording fails the run with engine_unavailable instead of throwing", async () => {
    const events = await collect("replay");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ status: "failed", errorCode: "engine_unavailable" });
  });
});

describe("contract helpers", () => {
  it("expectNoKey rejects events that contain the key", () => {
    const leaky: RunEvent = {
      type: "run.finished",
      t: 0,
      status: "failed",
      errorCode: "internal",
      errorMessage: `oops ${CONTRACT_KEY}`,
      turns: 0,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0,
    };
    expect(() => expectNoKey([leaky])).toThrow();
  });

  it("formatLogArgs exposes keys inside objects and Error properties", () => {
    expect(formatLogArgs([{ nested: { k: CONTRACT_KEY } }])).toContain(CONTRACT_KEY);
    const err = Object.assign(new Error("failed"), { detail: CONTRACT_KEY });
    expect(formatLogArgs([err])).toContain(CONTRACT_KEY);
  });
});
