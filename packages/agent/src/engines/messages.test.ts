import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import type {
  Message,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/messages/messages";
import { FixtureGitHubAdapter } from "@prc/mcp-server/github";
import { loadFixtureDir } from "@prc/mcp-server/github/fs";
import {
  DEFAULT_RUN_LIMITS,
  RunEvent,
  computeCostUsd,
  type GitHubReadPort,
  type ReviewEngineDeps,
  type RunLimits,
  type RunEvent as RunEventType,
} from "@prc/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { PROMPT_VERSION } from "../core/index.js";
import { contractInput, engineContract, expectNoKey, failingGitHubPort } from "../testing/index.js";
import { createMessagesEngine, TOOL_ALLOWLIST, type MessagesClient } from "./messages.js";

const DATASET = join(dirname(fileURLToPath(import.meta.url)), "../../../../evals/dataset/v1");

type Step = (
  params: MessageCreateParamsNonStreaming,
  signal?: AbortSignal,
) => Message | Promise<Message>;

function msg(
  content: Message["content"],
  stop: "tool_use" | "end_turn",
  usage: Partial<Record<"in" | "out" | "read" | "write", number>> = {},
): Message {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: {
      input_tokens: usage.in ?? 1000,
      output_tokens: usage.out ?? 100,
      cache_read_input_tokens: usage.read ?? 0,
      cache_creation_input_tokens: usage.write ?? 0,
    },
  } as unknown as Message;
}

const toolUse = (id: string, name: string, input: Record<string, unknown> = {}) =>
  ({ type: "tool_use", id, name, input }) as Message["content"][number];
const text = (t: string) =>
  ({ type: "text", text: t, citations: null }) as Message["content"][number];

/** Scripted client: each call consumes one step and records a deep copy of the params. */
function scripted(steps: Step[]) {
  const calls: MessageCreateParamsNonStreaming[] = [];
  const client: MessagesClient = {
    messages: {
      create: async (params, options) => {
        calls.push(structuredClone(params));
        const step = steps[calls.length - 1];
        if (!step) throw new Error("no more steps");
        return step(params, options?.signal);
      },
    },
  };
  return { client, calls };
}

async function collect(
  steps: Step[],
  opts: { limits?: Partial<RunLimits>; signal?: AbortSignal; deps?: ReviewEngineDeps } = {},
) {
  const s = scripted(steps);
  const events: RunEventType[] = [];
  const engine = createMessagesEngine({ createClient: () => s.client, backoffMs: [0, 0] });
  const input = contractInput({
    pr: fx.ref,
    headSha: fx.headSha as never,
    limits: { ...DEFAULT_RUN_LIMITS, ...opts.limits },
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  for await (const e of engine.run(input, opts.deps ?? { github: fx.port })) events.push(e);
  return { events, calls: s.calls };
}

const fx = {} as {
  ref: never;
  headSha: string;
  port: GitHubReadPort;
  line: { path: string; line: number };
};

const finishedOf = (events: RunEventType[]) => {
  const f = events[events.length - 1];
  if (f?.type !== "run.finished") throw new Error("no run.finished");
  return f;
};
const validReview = () =>
  JSON.stringify({
    summary: "One issue.",
    riskScore: 40,
    comments: [
      {
        path: fx.line.path,
        line: fx.line.line,
        severity: "major",
        category: "bug",
        title: "Problem",
        body: "This is wrong.",
      },
    ],
  });

beforeAll(async () => {
  const fixture = await loadFixtureDir(DATASET, "coupon-redemption");
  const port = new FixtureGitHubAdapter([fixture]);
  const info = await port.getPullRequest(fixture.ref);
  const files = await port.listChangedFiles(fixture.ref, info.headSha);
  const { parsePatch } = await import("@prc/shared");
  for (const f of files) {
    const add = f.patch
      ? parsePatch(f.patch)
          .flatMap((h) => h.lines)
          .find((l) => l.type === "add")
      : undefined;
    if (add?.newLine) {
      fx.line = { path: f.filename, line: add.newLine };
      break;
    }
  }
  Object.assign(fx, { ref: fixture.ref, headSha: info.headSha, port });
});

describe("MessagesLoopEngine", () => {
  it("never cuts the closing delimiter or the meta line off a large tool result", async () => {
    const files = Array.from({ length: 160 }, (_, i) => ({
      filename: `src/${'"'.repeat(60)}${"p".repeat(120)}${i}.ts`,
      status: "modified" as const,
      additions: 1,
      deletions: 0,
      changes: 1,
      patch: "@@ -1 +1 @@\n-a\n+b\n",
    }));
    const github: GitHubReadPort = {
      ...fx.port,
      getPullRequest: async (pr) => ({
        ...(await fx.port.getPullRequest(pr)),
        body: "\n".repeat(4000),
      }),
      listChangedFiles: async () => files,
    };
    const { calls } = await collect(
      [
        () => msg([toolUse("t1", "get_pr_overview")], "tool_use"),
        () => msg([text("{}")], "end_turn"),
      ],
      { deps: { github } },
    );
    const sent = JSON.parse(JSON.stringify(calls[1]?.messages.at(-1)?.content)) as Array<{
      content: string;
    }>;
    const out = sent[0]?.content ?? "";
    expect(out.length).toBeGreaterThanOrEqual(60_000);
    expect(out).toMatch(/<<<END UNTRUSTED nonce=[0-9a-f]+>>>(\nmeta: .*)?$/);
  });

  it("runs the tool loop, caches tools and the latest tool result, and validates the answer", async () => {
    const { events, calls } = await collect([
      () => msg([toolUse("t1", "get_pr_overview")], "tool_use"),
      () => msg([toolUse("t2", "get_pr_diff")], "tool_use", { read: 800 }),
      () => msg([text(validReview())], "end_turn", { read: 1500 }),
    ]);
    for (const e of events) expect(RunEvent.safeParse(e).success).toBe(true);
    expect(finishedOf(events)).toMatchObject({ status: "succeeded", turns: 3 });
    expect(events.filter((e) => e.type === "result")).toHaveLength(1);
    // Tool events precede that turn's usage event.
    const types = events.map((e) => e.type);
    expect(types.indexOf("tool.finished")).toBeLessThan(types.indexOf("usage"));
    expect(types.filter((x) => x === "usage")).toHaveLength(3);
    // Cache breakpoints: last tool and only the newest tool result.
    const first = calls[0];
    expect(first?.tools?.at(-1)).toHaveProperty("cache_control");
    expect(first?.tools?.map((t) => (t as { name: string }).name).sort()).toEqual(
      [...TOOL_ALLOWLIST].sort(),
    );
    const marked = (c: MessageCreateParamsNonStreaming) =>
      JSON.stringify(c.messages).split("cache_control").length - 1;
    expect(marked(calls[1] as never)).toBe(1);
    expect(marked(calls[2] as never)).toBe(1);
    expect(JSON.stringify(calls[2]?.messages)).toContain("t2");
    expect(JSON.stringify(calls[2]?.system)).toContain(PROMPT_VERSION);
    const total = finishedOf(events);
    expect(total.usage.cacheReadTokens).toBe(2300);
    expect(total.costUsd).toBeGreaterThan(0);
  });

  it("emits tool inputs within caps, errors for unknown tools and no PR text in messages", async () => {
    const { events } = await collect([
      () =>
        msg(
          [
            toolUse("t1", "get_pr_overview"),
            toolUse("t2", "write_file", { path: "x" }),
            toolUse("t3", "get_file_content", { path: "x".repeat(6000) }),
          ],
          "tool_use",
        ),
      () => msg([text(validReview())], "end_turn"),
    ]);
    const started = events.filter((e) => e.type === "tool.started");
    expect(started.map((e) => e.tool)).toEqual(["get_pr_overview", "get_file_content"]);
    for (const e of started) expect(JSON.stringify(e.input).length).toBeLessThanOrEqual(4096);
    const fin = events.filter((e) => e.type === "tool.finished");
    expect(fin).toHaveLength(2);
    expect(fin[1]).toMatchObject({ ok: false, errorCode: "tool_error" });
  });

  it("repairs invalid output once and reports repaired", async () => {
    const { events, calls } = await collect([
      () => msg([text("not json")], "end_turn"),
      () => msg([text(validReview())], "end_turn"),
    ]);
    expect(finishedOf(events).status).toBe("succeeded");
    expect(events.find((e) => e.type === "result")).toMatchObject({ repaired: true });
    expect(events.some((e) => e.type === "status" && e.phase === "repairing")).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.tool_choice).toEqual({ type: "none" });
  });

  it("ends invalid_output when the repair is still invalid", async () => {
    const { events, calls } = await collect([
      () => msg([text("nope")], "end_turn"),
      () => msg([text("still nope")], "end_turn"),
      () => msg([text(validReview())], "end_turn"),
    ]);
    expect(finishedOf(events)).toMatchObject({
      status: "invalid_output",
      errorCode: "invalid_output",
    });
    expect(calls).toHaveLength(2);
  });

  it("caps at maxTurns, disabling tools on the last turn", async () => {
    const { events, calls } = await collect(
      [
        () => msg([toolUse("t1", "get_pr_overview")], "tool_use"),
        () => msg([toolUse("t2", "get_pr_diff")], "tool_use"),
      ],
      { limits: { maxTurns: 2 } },
    );
    expect(finishedOf(events)).toMatchObject({ status: "capped", errorCode: "max_turns" });
    expect(calls[1]?.tool_choice).toEqual({ type: "none" });
  });

  it("answers on the last turn when tools are disabled", async () => {
    const { events } = await collect(
      [
        () => msg([toolUse("t1", "get_pr_overview")], "tool_use"),
        () => msg([text(validReview())], "end_turn"),
      ],
      { limits: { maxTurns: 2 } },
    );
    expect(finishedOf(events).status).toBe("succeeded");
  });

  it("stops before exceeding maxCostUsd", async () => {
    const big = { in: 2_000_000, out: 0 };
    const cost = computeCostUsd("claude-haiku-5-5", [
      { inputTokens: 2_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    ]);
    const { events, calls } = await collect(
      [
        () => msg([toolUse("t1", "get_pr_overview")], "tool_use", big),
        () => msg([text("{}")], "end_turn"),
      ],
      { limits: { maxCostUsd: cost * 1.5 } },
    );
    expect(calls).toHaveLength(1);
    const f = finishedOf(events);
    expect(f).toMatchObject({ status: "capped", errorCode: "max_budget" });
    expect(Number.isFinite(f.costUsd)).toBe(true);
  });

  it("maps a limit during the repair turn to capped", async () => {
    const cost = computeCostUsd("claude-haiku-5-5", [
      { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 },
    ]);
    const { events } = await collect([() => msg([text("bad")], "end_turn")], {
      limits: { maxCostUsd: cost * 1.5 },
    });
    expect(finishedOf(events)).toMatchObject({ status: "capped", errorCode: "max_budget" });
  });

  it.each([
    [401, "model_error", "The Anthropic API key was rejected."],
    [400, "model_error", "The model provider rejected the request."],
  ])("does not retry a %i response", async (status, code, message) => {
    const err = Anthropic.APIError.generate(status, {}, "upstream secret text", new Headers());
    const { events, calls } = await collect([
      () => {
        throw err;
      },
    ]);
    expect(calls).toHaveLength(1);
    const f = finishedOf(events);
    expect(f).toMatchObject({ status: "failed", errorCode: code, errorMessage: message });
    expect(JSON.stringify(events)).not.toContain("upstream secret");
  });

  it("retries 429 and 529 twice, then succeeds", async () => {
    const { events, calls } = await collect([
      () => {
        throw Anthropic.APIError.generate(429, {}, "x", new Headers());
      },
      () => {
        throw Anthropic.APIError.generate(529, {}, "x", new Headers());
      },
      () => msg([text(validReview())], "end_turn"),
    ]);
    expect(calls).toHaveLength(3);
    expect(finishedOf(events)).toMatchObject({ status: "succeeded", turns: 1 });
  });

  it("fails with engine_unavailable after two retries on network errors", async () => {
    const { events, calls } = await collect([
      () => {
        throw new Error("ECONNRESET secret.host");
      },
      () => {
        throw new Error("ECONNRESET");
      },
      () => {
        throw new Error("ECONNRESET");
      },
    ]);
    expect(calls).toHaveLength(3);
    const f = finishedOf(events);
    expect(f).toMatchObject({ status: "failed", errorCode: "engine_unavailable" });
    expect(f.errorMessage).not.toContain("secret.host");
    expect(f.costUsd).toBe(0);
  });

  it("does not retry programming errors", async () => {
    const { events, calls } = await collect([
      () => {
        throw new TypeError("x is not a function");
      },
      () => msg([text(validReview())], "end_turn"),
    ]);
    expect(calls).toHaveLength(1);
    expect(finishedOf(events)).toMatchObject({ status: "failed", errorCode: "internal" });
  });

  it("never leaks the API key from a thrown SDK error", async () => {
    const key = contractInput({}).apiKey.reveal();
    expect(key.length).toBeGreaterThan(0);
    const boom = () => {
      throw new Error(`request failed for key ${key}`);
    };
    const { events } = await collect([boom, boom, boom]);
    expect(JSON.stringify(events)).not.toContain(key);
    const typed = await collect([
      () => {
        throw Anthropic.APIError.generate(401, {}, `bad key ${key}`, new Headers());
      },
    ]);
    expect(JSON.stringify(typed.events)).not.toContain(key);
  });

  it("times out and cancels promptly with a hanging request", async () => {
    const hang: Step = (_p, signal) =>
      new Promise<Message>((_, reject) =>
        signal?.addEventListener("abort", () => reject(new Error("x"))),
      );
    const timed = await collect([hang], { limits: { timeoutMs: 40 } });
    expect(finishedOf(timed.events)).toMatchObject({ status: "timed_out", errorCode: "timeout" });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const cancelled = await collect([hang], { signal: controller.signal });
    expect(finishedOf(cancelled.events)).toMatchObject({
      status: "cancelled",
      errorCode: "aborted",
    });
  });

  it("reports an estimate for a request that was cut off before its usage arrived", async () => {
    const hang: Step = () => new Promise<Message>(() => undefined);
    const first = finishedOf((await collect([hang], { limits: { timeoutMs: 40 } })).events);
    expect(first).toMatchObject({ status: "timed_out", turns: 0, costUsd: 0 });
    // At least the full output allowance, and well under the per-run cap.
    const output = computeCostUsd("claude-haiku-5-5", [
      { inputTokens: 0, outputTokens: 4096, cacheReadTokens: 0, cacheWriteTokens: 0 },
    ]);
    expect(first.unsettledCostUsd).toBeGreaterThan(output);
    expect(first.unsettledCostUsd).toBeLessThan(0.75);

    const later = await collect([() => msg([toolUse("t1", "get_pr_overview")], "tool_use"), hang], {
      limits: { timeoutMs: 400 },
    });
    const end = finishedOf(later.events);
    expect(end).toMatchObject({ status: "timed_out", turns: 1 });
    expect(end.unsettledCostUsd).toBeGreaterThan(0);
  });

  it("reports no estimate when every request was answered or refused", async () => {
    const done = await collect([() => msg([text("{}")], "end_turn")]);
    expect(finishedOf(done.events)).not.toHaveProperty("unsettledCostUsd");
    const refused = await collect([
      () => {
        throw Anthropic.APIError.generate(401, {}, "no", new Headers());
      },
    ]);
    expect(finishedOf(refused.events)).not.toHaveProperty("unsettledCostUsd");
  });

  it("maps GitHub failures to fixed codes without calling the model", async () => {
    const { events, calls } = await collect([() => msg([text("{}")], "end_turn")], {
      deps: { github: failingGitHubPort() },
    });
    expect(calls).toHaveLength(0);
    expect(finishedOf(events)).toMatchObject({ status: "failed", errorCode: "github_unavailable" });
    expectNoKey(events);
  });
});

engineContract(
  "MessagesLoopEngine",
  () =>
    createMessagesEngine({
      createClient: () => scripted([() => msg([text("{}")], "end_turn")]).client,
      backoffMs: [0, 0],
    }),
  {},
);
