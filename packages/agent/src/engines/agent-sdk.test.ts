import { existsSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GitHubError,
  RunEvent,
  type ChangedFile,
  type GitHubReadPort,
  type ReviewEngineInput,
} from "@prc/shared";
import { contractInput, engineContract, expectNoKey, CONTRACT_KEY } from "../testing/index.js";
import { createAgentSdkEngine } from "./agent-sdk.js";

type Prompts = () => Promise<string>;
type Script = (next: Prompts, options: Record<string, unknown>) => AsyncGenerator<unknown>;

const h = vi.hoisted(() => ({
  script: null as null | Script,
  calls: [] as Array<{ options: Record<string, unknown> }>,
  closed: 0,
  throwOnCall: false,
  seenCwd: [] as string[],
}));

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: (args: {
    prompt: AsyncIterable<{ message: { content: string } }>;
    options: Record<string, unknown>;
  }) => {
    if (h.throwOnCall) throw new Error("spawn failed with secret text");
    h.calls.push({ options: args.options });
    h.seenCwd.push(String(args.options["cwd"]));
    const it = args.prompt[Symbol.asyncIterator]();
    const next = async (): Promise<string> => {
      const r = await it.next();
      return r.done ? "" : r.value.message.content;
    };
    if (!h.script) throw new Error("no script");
    const gen = h.script(next, args.options);
    return Object.assign(gen, {
      close: () => {
        h.closed += 1;
      },
    });
  },
}));

const FILE: ChangedFile = {
  filename: "src/a.ts",
  status: "modified",
  additions: 1,
  deletions: 0,
  changes: 1,
  patch: "@@ -1,2 +1,3 @@\n a\n+b\n c",
};

function port(overrides: Partial<GitHubReadPort> = {}): GitHubReadPort {
  const unused = () => Promise.reject(new Error("unused"));
  return {
    getPullRequest: unused,
    listChangedFiles: () => Promise.resolve([FILE]),
    getTree: unused,
    getFileContent: unused,
    listReviewComments: unused,
    listCommitAuthors: unused,
    ...overrides,
  };
}

const GOOD = {
  summary: "One issue found.",
  riskScore: 30,
  comments: [
    {
      path: "src/a.ts",
      line: 2,
      severity: "minor",
      category: "bug",
      title: "Check this line",
      body: "This line may misbehave.",
    },
  ],
};

const USAGE = {
  input_tokens: 1000,
  output_tokens: 200,
  cache_read_input_tokens: 500,
  cache_creation_input_tokens: 100,
};

const T = (name: string) => `mcp__repo-context__${name}`;
const assistant = (id: string, content: unknown[], usage: unknown = USAGE) => ({
  type: "assistant",
  parent_tool_use_id: null,
  message: { id, content, usage },
});
const toolUse = (id: string, name: string, input: unknown = {}) => ({
  type: "tool_use",
  id,
  name,
  input,
});
const toolResult = (id: string, text = "data", is_error = false) => ({
  type: "user",
  parent_tool_use_id: null,
  message: { content: [{ type: "tool_result", tool_use_id: id, is_error, content: text }] },
});
const success = (output: unknown, cost = 0.01) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  total_cost_usd: cost,
  structured_output: output,
  result: "",
});
const failure = (subtype: string, extra: Record<string, unknown> = {}) => ({
  type: "result",
  subtype,
  is_error: true,
  total_cost_usd: 0.02,
  ...extra,
});

async function* happy(next: Prompts): AsyncGenerator<unknown> {
  await next();
  yield assistant("m1", [toolUse("t1", T("get_pr_diff"), { page: 1 })]);
  yield toolResult("t1", "diff text");
  yield assistant("m2", [{ type: "text", text: "done" }]);
  yield success(GOOD);
}

async function collect(
  input: Partial<ReviewEngineInput> = {},
  github: GitHubReadPort = port(),
): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const e of createAgentSdkEngine().run(contractInput(input), { github }))
    events.push(e);
  return events;
}
const last = (events: RunEvent[]) =>
  events[events.length - 1] as Extract<RunEvent, { type: "run.finished" }>;

beforeEach(() => {
  h.script = happy;
  h.calls = [];
  h.closed = 0;
  h.throwOnCall = false;
  h.seenCwd = [];
});

engineContract("agent-sdk", () => createAgentSdkEngine(), { deps: { github: port() } });

describe("agent-sdk engine", () => {
  it("runs the happy path: paired tools, usage after tools, costs, result", async () => {
    const events = await collect();
    for (const e of events) expect(RunEvent.safeParse(e).success).toBe(true);
    const types = events.map((e) => e.type);
    expect(types.indexOf("tool.finished")).toBeGreaterThan(types.indexOf("tool.started"));
    const usage = events.filter((e) => e.type === "usage");
    expect(usage).toHaveLength(2);
    // The first turn's usage comes after that turn's tool.finished.
    expect(types.indexOf("usage")).toBeGreaterThan(types.indexOf("tool.finished"));
    expect(events.find((e) => e.type === "tool.started")).toMatchObject({
      tool: "get_pr_diff",
      input: { page: 1 },
      turn: 1,
    });
    expect(events.find((e) => e.type === "tool.finished")).toMatchObject({
      ok: true,
      outputBytes: 9,
    });
    const end = last(events);
    expect(end.status).toBe("succeeded");
    expect(end.turns).toBe(2);
    expect(end.sdkCostUsd).toBe(0.01);
    expect(end.usage.cacheReadTokens).toBe(1000);
    expect(Number.isFinite(end.costUsd) && end.costUsd > 0).toBe(true);
    expect(events.filter((e) => e.type === "result")).toHaveLength(1);
  });

  it("configures the SDK in isolation and keeps host secrets out of env", async () => {
    vi.stubEnv("GITHUB_TOKEN", "gh-host-token-value");
    vi.stubEnv("DATABASE_URL", "db-host-url-value");
    try {
      await collect();
    } finally {
      vi.unstubAllEnvs();
    }
    const o = h.calls[0]?.options ?? {};
    expect(o["tools"]).toEqual([]);
    expect(o["settingSources"]).toEqual([]);
    expect(o["strictMcpConfig"]).toBe(true);
    expect(o["persistSession"]).toBe(false);
    expect(o["maxTurns"]).toBe(12);
    expect(o["maxBudgetUsd"]).toBe(0.75);
    expect(o["model"]).toBe("claude-haiku-5-5");
    expect((o["outputFormat"] as { type: string }).type).toBe("json_schema");
    expect(Object.keys(o["mcpServers"] as object)).toEqual(["repo-context"]);
    expect([...(o["allowedTools"] as string[])].sort()).toEqual(
      [
        "get_pr_overview",
        "get_pr_diff",
        "get_file_content",
        "find_related_files",
        "get_ownership",
        "get_past_review_comments",
      ]
        .map(T)
        .sort(),
    );
    expect(o["disallowedTools"]).toEqual(["Bash", "Edit", "Write", "WebFetch", "WebSearch"]);
    expect((o["allowedTools"] as string[]).every((n) => n.startsWith("mcp__repo-context__"))).toBe(
      true,
    );
    const env = o["env"] as Record<string, string>;
    expect(Object.keys(env).sort()).toEqual(
      [
        "ANTHROPIC_API_KEY",
        "CLAUDE_CODE_DISABLE_AUTO_MEMORY",
        "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
        "CLAUDE_CONFIG_DIR",
        "HOME",
        "PATH",
        "TMPDIR",
      ].sort(),
    );
    expect(env["CLAUDE_CODE_DISABLE_AUTO_MEMORY"]).toBe("1");
    expect(JSON.stringify(env)).not.toContain("gh-host-token-value");
    expect(JSON.stringify(env)).not.toContain("db-host-url-value");
    expect(env["ANTHROPIC_API_KEY"]).toBe(CONTRACT_KEY);
    expect(env["HOME"]).toContain("prc-sdk-");
    expect(h.closed).toBeGreaterThan(0);
  });

  it("creates the temp cwd for the run and removes it afterwards", async () => {
    let existedDuring = false;
    h.script = async function* (next, options) {
      await next();
      existedDuring = existsSync(String(options["cwd"]));
      yield success(GOOD);
    };
    await collect();
    expect(existedDuring).toBe(true);
    expect(existsSync(h.seenCwd[0] ?? "")).toBe(false);
  });

  it("uses a plain-text result when there is no structured output", async () => {
    h.script = async function* (next) {
      await next();
      yield { ...success(undefined), result: JSON.stringify(GOOD) };
    };
    expect(last(await collect()).status).toBe("succeeded");
  });

  it("runs one repair turn in the same process and marks the result repaired", async () => {
    const prompts: string[] = [];
    h.script = async function* (next) {
      prompts.push(await next());
      yield assistant("m1", [], USAGE);
      yield success({ summary: "", riskScore: 5, comments: [] });
      prompts.push(await next());
      yield assistant("m2", [], USAGE);
      yield success(GOOD, 0.02);
    };
    const events = await collect();
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("not valid");
    expect(h.calls).toHaveLength(1);
    expect(events.some((e) => e.type === "status" && e.phase === "repairing")).toBe(true);
    expect(events.find((e) => e.type === "result")).toMatchObject({ repaired: true });
    expect(last(events)).toMatchObject({ status: "succeeded", turns: 2, sdkCostUsd: 0.02 });
  });

  it("ends as invalid_output when the repair is still invalid", async () => {
    h.script = async function* (next) {
      await next();
      yield success({ nope: true });
      await next();
      yield success({ nope: true });
    };
    const end = last(await collect());
    expect(end).toMatchObject({
      status: "invalid_output",
      errorCode: "invalid_output",
      errorMessage: "The model did not return a valid review.",
    });
  });

  it.each([
    ["error_max_turns", "capped", "max_turns"],
    ["error_max_budget_usd", "capped", "max_budget"],
    ["error_max_structured_output_retries", "invalid_output", "invalid_output"],
    ["error_during_execution", "failed", "model_error"],
  ])("maps SDK result %s to %s/%s", async (subtype, status, code) => {
    h.script = async function* (next) {
      await next();
      yield assistant("m1", [], USAGE);
      yield failure(subtype);
    };
    const end = last(await collect());
    expect(end).toMatchObject({ status, errorCode: code, sdkCostUsd: 0.02 });
    expect(end.costUsd).toBeGreaterThan(0);
  });

  it.each([
    [401, "engine_unavailable"],
    [403, "engine_unavailable"],
    [400, "invalid_request"],
    [500, "model_error"],
    [null, "model_error"],
  ])("maps an API error with HTTP %s to %s with fixed text", async (httpStatus, code) => {
    h.script = async function* (next) {
      await next();
      yield {
        type: "result",
        subtype: "success",
        is_error: true,
        api_error_status: httpStatus,
        total_cost_usd: 0,
        result: "upstream said: sk-secret leaked",
      };
    };
    const end = last(await collect());
    expect(end).toMatchObject({ status: "failed", errorCode: code });
    expect(end.errorMessage).not.toContain("upstream");
  });

  it.each([
    ["error_max_turns", "capped", "max_turns"],
    ["error_max_budget_usd", "capped", "max_budget"],
  ])("maps %s during the repair turn to %s/%s", async (subtype, status, code) => {
    h.script = async function* (next) {
      await next();
      yield success({ bad: 1 });
      await next();
      yield failure(subtype);
    };
    expect(last(await collect())).toMatchObject({ status, errorCode: code });
  });

  it("fails the repair with model_error when the repair turn errors", async () => {
    h.script = async function* (next) {
      await next();
      yield success({ bad: 1 });
      await next();
      yield failure("error_during_execution");
    };
    expect(last(await collect())).toMatchObject({ status: "failed", errorCode: "model_error" });
  });

  it("skips the repair with capped when the turn limit is already used", async () => {
    h.script = async function* (next) {
      await next();
      yield assistant("m1", [], USAGE);
      yield success({ bad: 1 });
    };
    const events = await collect({ limits: { maxTurns: 1, maxCostUsd: 0.75, timeoutMs: 60_000 } });
    expect(last(events)).toMatchObject({ status: "capped", errorCode: "max_turns" });
  });

  it("stops with capped when the computed cost reaches the limit", async () => {
    h.script = async function* (next) {
      await next();
      yield assistant("m1", [toolUse("t1", T("get_pr_diff"))], {
        input_tokens: 5_000_000,
        output_tokens: 0,
      });
      yield toolResult("t1");
      yield assistant("m2", [], USAGE);
      yield success(GOOD);
    };
    const events = await collect({ model: "claude-sonnet-5-5" });
    expect(last(events)).toMatchObject({ status: "capped", errorCode: "max_budget" });
    expect(last(events).costUsd).toBeGreaterThanOrEqual(0.75);
  });

  it("skips the repair with capped when the cost limit is already used", async () => {
    h.script = async function* (next) {
      await next();
      yield assistant("m1", [], { input_tokens: 5_000_000, output_tokens: 0 });
      yield success({ bad: 1 });
    };
    const events = await collect({ model: "claude-sonnet-5-5" });
    expect(last(events)).toMatchObject({ status: "capped", errorCode: "max_budget" });
  });

  it("ends timed_out when the time limit passes, and cancelled on abort", async () => {
    h.script = async function* (next) {
      await next();
      yield assistant("m1", [toolUse("t1", T("get_pr_diff"))], USAGE);
      await new Promise<never>(() => undefined);
    };
    const timed = await collect({ limits: { maxTurns: 12, maxCostUsd: 0.75, timeoutMs: 60 } });
    expect(last(timed)).toMatchObject({ status: "timed_out", errorCode: "timeout" });
    // The unfinished tool still gets its finish event, before the terminal event.
    const started = timed.filter((e) => e.type === "tool.started").length;
    expect(timed.filter((e) => e.type === "tool.finished")).toHaveLength(started);

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    const cancelled = await collect({ signal: controller.signal });
    expect(last(cancelled)).toMatchObject({ status: "cancelled", errorCode: "aborted" });
    expectNoKey(cancelled);
  });

  it("reports an estimate for a turn that was cut off before its usage arrived", async () => {
    h.script = async function* (next) {
      await next();
      yield await new Promise<never>(() => undefined);
    };
    const limits = { maxTurns: 12, maxCostUsd: 0.75, timeoutMs: 60 };
    // Nothing is known about the size of a first turn, so the whole cap is assumed.
    expect(last(await collect({ limits }))).toMatchObject({
      status: "timed_out",
      costUsd: 0,
      unsettledCostUsd: 0.75,
    });
    h.script = async function* (next) {
      await next();
      yield success({ summary: "s", riskScore: 1, comments: [] });
    };
    expect(last(await collect())).not.toHaveProperty("unsettledCostUsd");
  });

  it("ends timed_out when the time limit passes during the repair turn", async () => {
    h.script = async function* (next) {
      await next();
      yield success({ bad: 1 });
      await next();
      await new Promise<never>(() => undefined);
    };
    const events = await collect({ limits: { maxTurns: 12, maxCostUsd: 0.75, timeoutMs: 80 } });
    expect(last(events)).toMatchObject({ status: "timed_out", errorCode: "timeout" });
  });

  it("fails with engine_unavailable when the SDK cannot start", async () => {
    h.throwOnCall = true;
    const end = last(await collect());
    expect(end).toMatchObject({ status: "failed", errorCode: "engine_unavailable" });
    expect(end.errorMessage).not.toContain("secret");
  });

  it("fails with model_error when the SDK stream ends without a result", async () => {
    h.script = async function* (next) {
      await next();
      yield* [];
    };
    expect(last(await collect())).toMatchObject({ status: "failed", errorCode: "model_error" });
  });

  it("fails with model_error when the SDK stream throws", async () => {
    h.script = async function* (next) {
      await next();
      yield* [];
      throw new Error("boom with upstream text");
    };
    const end = last(await collect());
    expect(end).toMatchObject({ status: "failed", errorCode: "model_error" });
    expect(end.errorMessage).toBe("The model request failed.");
  });

  it.each([
    ["not_found", "github_not_found"],
    ["forbidden", "github_forbidden"],
    ["rate_limited", "github_rate_limited"],
    ["network", "github_unavailable"],
  ] as const)("maps a GitHub %s failure to %s", async (gh, code) => {
    const end = last(
      await collect({}, port({ listChangedFiles: () => Promise.reject(new GitHubError(gh)) })),
    );
    expect(end).toMatchObject({ status: "failed", errorCode: code });
    expect(h.calls).toHaveLength(0);
  });

  it("maps a non-GitHub listing failure to github_unavailable", async () => {
    const end = last(
      await collect({}, port({ listChangedFiles: () => Promise.reject(new Error("x")) })),
    );
    expect(end.errorCode).toBe("github_unavailable");
  });

  it("only reports registered tools, bounds inputs and marks failed tools", async () => {
    h.script = async function* (next) {
      await next();
      yield assistant("m1", [
        toolUse("s1", "StructuredOutput", GOOD),
        toolUse("t1", T("get_file_content"), { path: "x".repeat(5000) }),
        toolUse("t1", T("get_file_content")),
        toolUse("t2", T("get_pr_diff"), "not an object"),
        { type: "text", text: "hi" },
        { type: "tool_use", id: 5, name: 7 },
      ]);
      yield toolResult("s1");
      yield toolResult("t1", "oops", true);
      yield {
        type: "user",
        parent_tool_use_id: null,
        message: {
          content: [{ type: "tool_result", tool_use_id: "t2", content: [{ text: "ab" }, {}] }],
        },
      };
      yield { type: "user", parent_tool_use_id: null, message: { content: "plain" } };
      yield { type: "assistant", parent_tool_use_id: "sub", message: { id: "z", content: [] } };
      yield { type: "system" };
      yield success(GOOD);
    };
    const events = await collect();
    const started = events.filter((e) => e.type === "tool.started");
    expect(started.map((e) => e.tool)).toEqual(["get_file_content", "get_pr_diff"]);
    expect(started[0]?.input).toEqual({ truncated: true });
    expect(started[1]?.input).toEqual({});
    const finished = events.filter((e) => e.type === "tool.finished");
    expect(finished).toMatchObject([
      { ok: false, errorCode: "tool_error" },
      { ok: true, outputBytes: 2 },
    ]);
  });

  it("tolerates malformed usage and a non-finite SDK cost", async () => {
    h.script = async function* (next) {
      await next();
      yield assistant("m1", "nope" as never, "bad");
      yield { ...success(GOOD), total_cost_usd: Number.NaN };
    };
    const end = last(await collect());
    expect(end).toMatchObject({ status: "succeeded", sdkCostUsd: 0, costUsd: 0 });
  });

  it("never leaks the key and passes an optional executable path through", async () => {
    const events: RunEvent[] = [];
    const engine = createAgentSdkEngine({ pathToClaudeCodeExecutable: "/opt/claude" });
    for await (const e of engine.run(contractInput(), { github: port() })) events.push(e);
    expectNoKey(events);
    expect(h.calls[0]?.options["pathToClaudeCodeExecutable"]).toBe("/opt/claude");
  });

  it("stops the SDK when the consumer stops iterating", async () => {
    const stream = createAgentSdkEngine().run(contractInput(), { github: port() });
    const it = stream[Symbol.asyncIterator]();
    await it.next();
    await it.return?.();
    expect(h.calls.length).toBeLessThanOrEqual(1);
  });
});
