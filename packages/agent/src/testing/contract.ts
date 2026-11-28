import { format } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  DEFAULT_RUN_LIMITS,
  RunEvent,
  Secret,
  type GitHubReadPort,
  type ReviewEngine,
  type ReviewEngineDeps,
  type ReviewEngineInput,
} from "@prc/shared";

export const CONTRACT_SHA = "0123456789abcdef0123456789abcdef01234567";
/** A BYO-style key; the contract asserts it never shows up in an event, a log or stdout/stderr. */
export const CONTRACT_KEY = "sk-ant-contract-test-0123456789-DO-NOT-LEAK";

const ABORT_AFTER_MS = 50;
const ABORT_DEADLINE_MS = 2000;

/** A read port that rejects every call: engines must turn failures into events, not throw. */
export function failingGitHubPort(): GitHubReadPort {
  const fail = () => Promise.reject(new Error("github unavailable (contract test)"));
  return {
    getPullRequest: fail,
    listChangedFiles: fail,
    getTree: fail,
    getFileContent: fail,
    listReviewComments: fail,
    listCommitAuthors: fail,
  };
}

/** A read port whose calls never settle: engines must still end on abort. */
export function hangingGitHubPort(): GitHubReadPort {
  const hang = () => new Promise<never>(() => undefined);
  return {
    getPullRequest: hang,
    listChangedFiles: hang,
    getTree: hang,
    getFileContent: hang,
    listReviewComments: hang,
    listCommitAuthors: hang,
  };
}

export function contractInput(overrides: Partial<ReviewEngineInput> = {}): ReviewEngineInput {
  return {
    runId: "run-contract-1",
    pr: { owner: "acme", repo: "shop", number: 1 },
    headSha: CONTRACT_SHA,
    model: "claude-haiku-5-5",
    apiKey: new Secret(CONTRACT_KEY),
    limits: DEFAULT_RUN_LIMITS,
    signal: new AbortController().signal,
    ...overrides,
  };
}

async function collect(
  engine: ReviewEngine,
  input: ReviewEngineInput,
  deps: ReviewEngineDeps,
): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const e of engine.run(input, deps)) events.push(e);
  return events;
}

/** Renders log arguments like Node does, so keys inside objects and Error properties show up. */
export function formatLogArgs(args: readonly unknown[]): string {
  return format(...args);
}

function spyOnWrite(
  stream: NodeJS.WriteStream,
  record: (...args: unknown[]) => void,
): MockInstance {
  const original = stream.write.bind(stream) as (...args: unknown[]) => boolean;
  return vi.spyOn(stream, "write").mockImplementation(((...args: unknown[]) => {
    record(args[0]);
    return original(...args);
  }) as typeof stream.write);
}

/** Rejects instead of hanging the suite when a stream never ends. */
function within<T>(ms: number, promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`stream did not end within ${ms} ms`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** The key must be absent from every event, whatever the scenario. */
export function expectNoKey(events: readonly RunEvent[]): void {
  const serialized = JSON.stringify(events);
  expect(serialized).not.toContain(CONTRACT_KEY);
  expect(serialized).not.toContain("sk-ant-");
}

function expectTerminated(events: readonly RunEvent[]): void {
  expect(events.filter((e) => e.type === "run.finished")).toHaveLength(1);
  expect(events[events.length - 1]?.type).toBe("run.finished");
}

/** Runs an engine, aborting `ABORT_AFTER_MS` after the start; measures the delay from the abort. */
async function runWithTimedAbort(
  engine: ReviewEngine,
  deps: ReviewEngineDeps,
): Promise<{ events: RunEvent[]; msAfterAbort: number }> {
  const controller = new AbortController();
  let abortedAt = 0;
  const timer = setTimeout(() => {
    abortedAt = Date.now();
    controller.abort();
  }, ABORT_AFTER_MS);
  try {
    const events = await within(
      ABORT_AFTER_MS + ABORT_DEADLINE_MS + 500,
      collect(engine, contractInput({ signal: controller.signal }), deps),
    );
    return { events, msAfterAbort: abortedAt === 0 ? 0 : Date.now() - abortedAt };
  } finally {
    clearTimeout(timer);
  }
}

/** Registers the architecture section 4 engine rules as Vitest tests for `makeEngine()`. */
export function engineContract(
  name: string,
  makeEngine: () => ReviewEngine,
  options: { deps?: ReviewEngineDeps } = {},
): void {
  const deps = options.deps ?? { github: failingGitHubPort() };

  describe(`engine contract: ${name}`, () => {
    let spies: MockInstance[] = [];
    let output: string[] = [];

    beforeEach(() => {
      output = [];
      const record = (...args: unknown[]) => {
        output.push(formatLogArgs(args));
      };

      spies = [
        ...(["log", "info", "warn", "error", "debug", "dir"] as const).map((level) =>
          vi.spyOn(console, level).mockImplementation(record),
        ),
        spyOnWrite(process.stdout, record),
        spyOnWrite(process.stderr, record),
      ];
    });

    afterEach(() => {
      spies.forEach((s) => s.mockRestore());
      const captured = output.join("\n");
      expect(captured).not.toContain(CONTRACT_KEY);
    });

    it("emits only schema-valid events and the engine kind is set", async () => {
      const engine = makeEngine();
      expect(["agent-sdk", "messages", "replay", "claude-cli"]).toContain(engine.kind);
      for (const e of await collect(engine, contractInput(), deps)) {
        expect(RunEvent.safeParse(e).success).toBe(true);
      }
    });

    it("ends with exactly one terminal run.finished, with nothing after it", async () => {
      expectTerminated(await collect(makeEngine(), contractInput(), deps));
    });

    it("keeps events in order: no pipeline events, at most one result before the end", async () => {
      const events = await collect(makeEngine(), contractInput(), deps);
      const types = events.map((e) => e.type);
      expect(types).not.toContain("run.started");
      expect(types).not.toContain("pr.loaded");
      const resultAt = types.indexOf("result");
      if (resultAt !== -1) expect(resultAt).toBeLessThan(types.length - 1);
      expect(types.filter((t) => t === "result").length).toBeLessThanOrEqual(1);
    });

    it("emits exactly one result when the run succeeded", async () => {
      const events = await collect(makeEngine(), contractInput(), deps);
      const last = events[events.length - 1];
      if (last?.type === "run.finished" && last.status === "succeeded") {
        expect(events.filter((e) => e.type === "result")).toHaveLength(1);
      }
    });

    it("pairs every tool.started with one later tool.finished of the same seq", async () => {
      const events = await collect(makeEngine(), contractInput(), deps);
      const started = new Map<number, number>();
      const finished = new Set<number>();
      events.forEach((e, i) => {
        if (e.type === "tool.started") {
          expect(started.has(e.seq)).toBe(false);
          started.set(e.seq, i);
        }
        if (e.type === "tool.finished") {
          expect(finished.has(e.seq)).toBe(false);
          expect(started.get(e.seq)).toBeLessThan(i);
          finished.add(e.seq);
        }
      });
      expect([...finished].sort()).toEqual([...started.keys()].sort());
    });

    it("has non-decreasing t and non-decreasing cumulative usage and cost", async () => {
      const events = await collect(makeEngine(), contractInput(), deps);
      let t = 0;
      let cost = 0;
      let tokens = [0, 0, 0, 0];
      for (const e of events) {
        expect(e.t).toBeGreaterThanOrEqual(t);
        t = e.t;
        if (e.type === "usage" || e.type === "run.finished") {
          const u = e.type === "usage" ? e.total : e.usage;
          const next = [u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens];
          next.forEach((n, i) => expect(n).toBeGreaterThanOrEqual(tokens[i] ?? 0));
          tokens = next;
          expect(e.costUsd).toBeGreaterThanOrEqual(cost);
          cost = e.costUsd;
        }
      }
    });

    it("never throws out of the iterator, even when the GitHub port fails", async () => {
      await expect(collect(makeEngine(), contractInput(), deps)).resolves.toBeInstanceOf(Array);
    });

    it("ends the stream within 2 s of an abort after the first event", async () => {
      const controller = new AbortController();
      const events: RunEvent[] = [];
      let abortedAt = 0;
      await within(
        ABORT_DEADLINE_MS + 500,
        (async () => {
          for await (const e of makeEngine().run(
            contractInput({ signal: controller.signal }),
            deps,
          )) {
            events.push(e);
            if (abortedAt === 0) {
              abortedAt = Date.now();
              controller.abort();
            }
          }
        })(),
      );
      expect(Date.now() - abortedAt).toBeLessThan(ABORT_DEADLINE_MS);
      expectTerminated(events);
      expectNoKey(events);
    });

    it.each([
      ["failing", failingGitHubPort],
      ["hanging", hangingGitHubPort],
    ])("ends within 2 s of a timed abort with a %s GitHub port", async (_label, makePort) => {
      const { events, msAfterAbort } = await runWithTimedAbort(makeEngine(), {
        github: makePort(),
      });
      expect(msAfterAbort).toBeLessThan(ABORT_DEADLINE_MS);
      expectTerminated(events);
      expectNoKey(events);
    });

    it("handles a signal that is already aborted, promptly and without throwing", async () => {
      const controller = new AbortController();
      controller.abort();
      const started = Date.now();
      const events = await within(
        ABORT_DEADLINE_MS + 500,
        collect(makeEngine(), contractInput({ signal: controller.signal }), {
          github: hangingGitHubPort(),
        }),
      );
      expect(Date.now() - started).toBeLessThan(ABORT_DEADLINE_MS);
      expectTerminated(events);
      expectNoKey(events);
    });

    it("never leaks the API key into any event", async () => {
      expectNoKey(await collect(makeEngine(), contractInput(), deps));
    });
  });
}
