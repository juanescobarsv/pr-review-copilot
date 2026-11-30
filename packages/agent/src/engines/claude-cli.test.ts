import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FixtureGitHubAdapter } from "@prc/mcp-server/github";
import { loadFixtureDir } from "@prc/mcp-server/github/fs";
import {
  RunEvent,
  computeCostUsd,
  parsePatch,
  type GitHubReadPort,
  type PullRequestRef,
  type RunEvent as RunEventType,
} from "@prc/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { contractInput, engineContract, expectNoKey } from "../testing/index.js";
import {
  answerOf,
  buildCliArgs,
  buildCliEnv,
  cliPrecisionFromEnv,
  createClaudeCliEngine,
  nextCursorOf,
  spawnRunner,
  type CliRunRequest,
  type CliRunResult,
  type CliRunner,
} from "./claude-cli.js";

const DATASET = join(dirname(fileURLToPath(import.meta.url)), "../../../../evals/dataset/v1");

const fx = {} as {
  ref: PullRequestRef;
  headSha: string;
  port: GitHubReadPort;
  line: { path: string; line: number };
};

beforeAll(async () => {
  const fixture = await loadFixtureDir(DATASET, "coupon-redemption");
  const port = new FixtureGitHubAdapter([fixture]);
  const info = await port.getPullRequest(fixture.ref);
  const files = await port.listChangedFiles(fixture.ref, info.headSha);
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

const USAGE = {
  input_tokens: 10,
  output_tokens: 200,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 3000,
};

function cliJson(answer: unknown, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: JSON.stringify(answer),
    structured_output: answer,
    total_cost_usd: 0.004,
    usage: USAGE,
    ...extra,
  });
}

const validAnswer = () => ({
  summary: "Adds coupon redemption.",
  riskScore: 45,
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

/** A runner that replays scripted results and records each request. */
function scripted(...steps: Array<CliRunResult | ((req: CliRunRequest) => CliRunResult)>) {
  const calls: CliRunRequest[] = [];
  const runner: CliRunner = (req) => {
    calls.push(req);
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (step === undefined) throw new Error("no step");
    return Promise.resolve(typeof step === "function" ? step(req) : step);
  };
  return { runner, calls };
}

function nth(calls: CliRunRequest[], i: number): CliRunRequest {
  const c = calls[i];
  if (!c) throw new Error(`no call ${String(i)}`);
  return c;
}

const ok = (stdout: string): CliRunResult => ({ code: 0, stdout, spawnFailed: false });

async function run(runner: CliRunner, input = {}) {
  const events: RunEventType[] = [];
  const engine = createClaudeCliEngine({ runner });
  for await (const e of engine.run(contractInput({ pr: fx.ref, headSha: fx.headSha, ...input }), {
    github: fx.port,
  }))
    events.push(e);
  return events;
}

const finished = (events: RunEventType[]) => {
  const last = events[events.length - 1];
  if (last?.type !== "run.finished") throw new Error("no run.finished");
  return last;
};

engineContract("claude-cli", () =>
  createClaudeCliEngine({
    runner: scripted(ok(cliJson({ summary: "x", riskScore: 0, comments: [] }))).runner,
  }),
);

describe("claude-cli engine", () => {
  it("pre-fetches context through the MCP tools and makes one tool-less CLI call", async () => {
    const { runner, calls } = scripted(ok(cliJson(validAnswer())));
    const events = await run(runner);
    for (const e of events) expect(RunEvent.safeParse(e).success).toBe(true);

    const tools = events.filter((e) => e.type === "tool.started").map((e) => e.tool);
    expect(tools[0]).toBe("get_pr_overview");
    expect(tools).toContain("get_pr_diff");

    expect(calls).toHaveLength(1);
    const req = nth(calls, 0);
    expect(req.args).toEqual(expect.arrayContaining(["-p", "--model", "haiku", "--tools", ""]));
    expect(req.args).toEqual(
      expect.arrayContaining(["--strict-mcp-config", "--no-session-persistence"]),
    );
    expect(req.args[req.args.indexOf("--setting-sources") + 1]).toBe("");
    expect(req.args[req.args.indexOf("--system-prompt") + 1]).toContain("You have NO tools");
    expect(req.stdin).toContain("<<<UNTRUSTED nonce=");
    expect(req.stdin).toContain("### Tool result: get_pr_diff");

    const result = events.find((e) => e.type === "result");
    expect(result?.type === "result" && result.result.comments).toHaveLength(1);
    const end = finished(events);
    expect(end.status).toBe("succeeded");
    expect(end.turns).toBe(1);
    expect(end.usage.cacheWriteTokens).toBe(3000);
    expect(end.costUsd).toBeCloseTo(
      computeCostUsd("claude-haiku-5-5", [
        { inputTokens: 10, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 3000 },
      ]),
    );
    expect(end.sdkCostUsd).toBe(0.004);
    expectNoKey(events);
  });

  it("runs a Haiku critic after the review, stamps verdicts and prices it on Haiku", async () => {
    const answer = {
      ...validAnswer(),
      comments: [{ ...validAnswer().comments[0], confidence: 80 }],
    };
    const { runner, calls } = scripted(
      ok(cliJson(answer)),
      ok(cliJson({ verdicts: [{ index: 0, supported: false, reason: "not in the diff" }] })),
    );
    const events: RunEventType[] = [];
    const engine = createClaudeCliEngine({ runner, critic: true });
    for await (const e of engine.run(
      contractInput({ pr: fx.ref, headSha: fx.headSha, model: "claude-sonnet-5-5" }),
      { github: fx.port },
    ))
      events.push(e);
    expect(calls).toHaveLength(2);
    const critic = nth(calls, 1);
    expect(critic.args[critic.args.indexOf("--model") + 1]).toBe("haiku");
    expect(critic.args[critic.args.indexOf("--system-prompt") + 1]).toContain("second reader");
    expect(critic.stdin).toContain("### Findings to check");
    expect(nth(calls, 0).args.join(" ")).not.toContain("verdict");
    const result = events.find((e) => e.type === "result");
    expect(result?.type === "result" && result.result.comments[0]?.verdict).toBe("unsupported");
    expect(result?.type === "result" && result.result.comments[0]?.confidence).toBe(80);
    const sonnetOne = {
      inputTokens: 10,
      outputTokens: 200,
      cacheReadTokens: 0,
      cacheWriteTokens: 3000,
    };
    expect(finished(events).costUsd).toBeCloseTo(
      computeCostUsd("claude-sonnet-5-5", [sonnetOne]) +
        computeCostUsd("claude-haiku-5-5", [sonnetOne]),
    );
  });

  it("keeps the review as written when the critic fails, and filters only when asked", async () => {
    const answer = {
      ...validAnswer(),
      comments: [{ ...validAnswer().comments[0], confidence: 40 }],
    };
    const bad = scripted(ok(cliJson(answer)), ok("not json"));
    const evs: RunEventType[] = [];
    for await (const e of createClaudeCliEngine({ runner: bad.runner, critic: true }).run(
      contractInput({ pr: fx.ref, headSha: fx.headSha }),
      { github: fx.port },
    ))
      evs.push(e);
    expect(finished(evs).status).toBe("succeeded");
    const kept = evs.find((e) => e.type === "result");
    expect(kept?.type === "result" && kept.result.comments).toHaveLength(1);

    const filtered: RunEventType[] = [];
    for await (const e of createClaudeCliEngine({
      runner: scripted(ok(cliJson(answer))).runner,
      precision: { minConfidence: 60 },
    }).run(contractInput({ pr: fx.ref, headSha: fx.headSha }), { github: fx.port }))
      filtered.push(e);
    const r2 = filtered.find((e) => e.type === "result");
    expect(r2?.type === "result" && r2.result.comments).toHaveLength(0);
  });

  it("maps the sonnet model to the sonnet alias", async () => {
    const { runner, calls } = scripted(ok(cliJson(validAnswer())));
    await run(runner, { model: "claude-sonnet-5-5" });
    expect(nth(calls, 0).args[nth(calls, 0).args.indexOf("--model") + 1]).toBe("sonnet");
  });

  it("repairs an invalid answer once with the context and the previous answer", async () => {
    const bad = { summary: "x", riskScore: 999, comments: [] };
    const { runner, calls } = scripted(ok(cliJson(bad)), ok(cliJson(validAnswer())));
    const events = await run(runner);
    expect(calls).toHaveLength(2);
    expect(nth(calls, 1).stdin).toContain("Your previous answer:");
    expect(nth(calls, 1).stdin).toContain("<<<UNTRUSTED nonce=");
    const result = events.find((e) => e.type === "result");
    expect(result?.type === "result" && result.repaired).toBe(true);
    expect(events.some((e) => e.type === "status" && e.phase === "repairing")).toBe(true);
    expect(finished(events).turns).toBe(2);
  });

  it("ends as invalid_output when the repair is still invalid", async () => {
    const { runner } = scripted(ok(cliJson({ nope: true })));
    const end = finished(await run(runner));
    expect(end.status).toBe("invalid_output");
    expect(end.errorCode).toBe("invalid_output");
  });

  it("reports a missing binary as engine_unavailable without calling the model", async () => {
    const { runner } = scripted({ code: null, stdout: "", spawnFailed: true });
    const end = finished(await run(runner));
    expect(end.errorCode).toBe("engine_unavailable");
    expect(end.turns).toBe(0);
  });

  it("reports oversized CLI output as model_error, not a missing CLI", async () => {
    const { runner } = scripted({ code: null, stdout: "", spawnFailed: false, overflow: true });
    expect(finished(await run(runner)).errorCode).toBe("model_error");
  });

  it("reports a logged-out CLI (non-zero exit, no JSON) as engine_unavailable", async () => {
    const { runner } = scripted({ code: 1, stdout: "Not logged in", spawnFailed: false });
    expect(finished(await run(runner)).errorCode).toBe("engine_unavailable");
  });

  it("reports a CLI error result as model_error and still records its usage", async () => {
    const { runner } = scripted(
      ok(cliJson(null, { is_error: true, subtype: "error_during_execution" })),
    );
    const end = finished(await run(runner));
    expect(end.errorCode).toBe("model_error");
    expect(end.turns).toBe(1);
  });

  it("stops at the turn limit before calling the CLI", async () => {
    const { runner, calls } = scripted(ok(cliJson(validAnswer())));
    const end = finished(
      await run(runner, {
        limits: { maxTurns: 0, maxCostUsd: 1, timeoutMs: 60_000 } as never,
      }),
    );
    expect(calls).toHaveLength(0);
    expect(end.errorCode).toBe("max_turns");
  });

  it("cuts pre-fetched context at the limit and says so", async () => {
    const { runner, calls } = scripted(ok(cliJson(validAnswer())));
    const engine = createClaudeCliEngine({ runner, maxContextChars: 500 });
    for await (const _ of engine.run(contractInput({ pr: fx.ref, headSha: fx.headSha }), {
      github: fx.port,
    }))
      void _;
    expect(nth(calls, 0).stdin).toContain("output cut at the context limit");
    expect(nth(calls, 0).stdin).toContain("the diff above is incomplete");
  });
});

describe("claude-cli helpers", () => {
  it("passes only an allowlisted environment: no API key, database URL or token", () => {
    const env = buildCliEnv({
      PATH: "/bin",
      HOME: "/home/u",
      ANTHROPIC_API_KEY: "sk-ant-x",
      ANTHROPIC_API_KEY_DEMO: "sk-ant-y",
      DATABASE_URL: "postgres://u:p@h/db",
      GITHUB_TOKEN: "ghp_x",
    });
    expect(env).toEqual({
      PATH: "/bin",
      HOME: "/home/u",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    });
  });

  it("reads structured output first, then JSON text, then fenced JSON", () => {
    const base = { type: "result" as const, subtype: "success", is_error: false };
    expect(answerOf({ ...base, structured_output: { a: 1 } })).toEqual({ a: 1 });
    expect(answerOf({ ...base, result: '{"a":2}' })).toEqual({ a: 2 });
    expect(answerOf({ ...base, result: '```json\n{"a":3}\n```' })).toEqual({ a: 3 });
    expect(answerOf({ ...base, result: "not json" })).toBe("not json");
  });

  it("reads the cursor from the trusted meta line only", () => {
    expect(nextCursorOf('data\nmeta: {"nextCursor":"abc"}')).toBe("abc");
    expect(nextCursorOf("meta: {broken")).toBeUndefined();
    expect(nextCursorOf("no meta")).toBeUndefined();
  });

  it("builds flags with the JSON schema last", () => {
    const args = buildCliArgs("claude-haiku-5-5", "SYS", "{}");
    expect(args.slice(-4)).toEqual(["--system-prompt", "SYS", "--json-schema", "{}"]);
  });

  it("spawns a real process, writes the prompt to stdin and reads its stdout", async () => {
    const dir = await mkdtemp(join(tmpdir(), "prc-cli-bin-"));
    const bin = join(dir, "fake-claude");
    await writeFile(
      bin,
      `#!/bin/sh\ninput=$(cat)\nprintf '{"type":"result","subtype":"success","is_error":false,"result":"%s","args":"%s"}' "$input" "$#"\n`,
    );
    await chmod(bin, 0o755);
    const res = await spawnRunner(bin)({
      args: ["-p", "x"],
      stdin: "hello",
      env: { PATH: process.env.PATH ?? "" },
      cwd: dir,
      signal: new AbortController().signal,
    });
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout)).toMatchObject({ result: "hello", args: "2" });
  });

  it("reports a binary that cannot start as spawnFailed", async () => {
    const res = await spawnRunner("/nonexistent/claude-binary")({
      args: [],
      stdin: "",
      env: {},
      cwd: tmpdir(),
      signal: new AbortController().signal,
    });
    expect(res.spawnFailed).toBe(true);
  });

  it("kills the process on abort", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const pending = spawnRunner("/bin/sleep")({
      args: ["30"],
      stdin: "",
      env: {},
      cwd: tmpdir(),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 50);
    const res = await pending;
    expect(res.code).not.toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("cliPrecisionFromEnv", () => {
  it("is empty by default and ignores malformed values", () => {
    expect(cliPrecisionFromEnv({})).toEqual({});
    expect(cliPrecisionFromEnv({ PRC_MIN_CONFIDENCE: "abc" })).toEqual({});
    expect(cliPrecisionFromEnv({ PRC_MIN_CONFIDENCE: "150" })).toEqual({});
    expect(cliPrecisionFromEnv({ PRC_MIN_CONFIDENCE: "" })).toEqual({});
  });
  it("reads the bar and the critic", () => {
    expect(cliPrecisionFromEnv({ PRC_MIN_CONFIDENCE: "70" })).toEqual({
      precision: { minConfidence: 70 },
    });
    expect(cliPrecisionFromEnv({ PRC_MIN_CONFIDENCE: "80", PRC_CRITIC: "1" })).toEqual({
      critic: true,
      precision: { minConfidence: 80, dropUnsupported: true },
    });
  });
});
