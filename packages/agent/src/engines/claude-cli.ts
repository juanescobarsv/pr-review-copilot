import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createRepoContextServer } from "@prc/mcp-server";
import {
  GitHubError,
  ReviewResult,
  buildDiffIndex,
  computeCostUsd,
  type ChangedFile,
  type ModelId,
  type ReviewEngine,
  type ReviewEngineDeps,
  type ReviewEngineInput,
  type RunErrorCode,
  type RunEvent,
  type RunStatus,
  type TokenUsage,
} from "@prc/shared";
import { z } from "zod";
import {
  RepairLimitError,
  buildSystemPrompt,
  collectSecretValues,
  CriticOutput,
  applyPrecision,
  applyVerdicts,
  buildCriticPrompt,
  finalizeReview,
  formatFindingsForCritic,
  mapLimitToStatus,
  type PrecisionOptions,
  type LimitKind,
} from "../core/index.js";
import { ZERO_USAGE, addUsage } from "../usage.js";

/**
 * `claude-cli` engine: runs the review on the local Claude Code subscription by spawning
 * `claude -p --model <haiku|sonnet>` headless (ADR-050). The server pre-fetches the PR overview
 * and diff through the same in-process `repo-context` MCP tools the other engines use (so the
 * untrusted-block wrapping is identical), then makes ONE tool-less model call, plus at most one
 * repair call. The subprocess gets no tools, no MCP servers, no settings, hooks, skills or
 * session, no API key and no project secrets. Local and eval use only: serverless hosts cannot
 * use a subscription, so the web app refuses this engine on Vercel.
 */

/** CLI model alias per model id (`claude -p --model haiku`). */
export const CLI_MODEL_ALIAS: Record<ModelId, string> = {
  "claude-haiku-5-5": "haiku",
  "claude-sonnet-5-5": "sonnet",
};

/** Upper bound on pre-fetched tool text sent to the model (about 40k tokens). */
export const MAX_CONTEXT_CHARS = 160_000;
const MAX_DIFF_PAGES = 12;
const MAX_STDOUT_BYTES = 4_000_000;
const MAX_STDERR_BYTES = 8_000;
const KILL_GRACE_MS = 2_000;

/** Environment variables the subprocess inherits; everything else (keys, DB URLs, tokens) is dropped. */
const INHERITED_ENV = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "CLAUDE_CONFIG_DIR",
] as const;

const RUN_ADDENDUM = `

## This run
You have NO tools in this run. The server already called get_pr_overview and get_pr_diff for you; their results are in the user message, each in the untrusted block format described above. Review using only that data. If the diff was cut short, say so in the summary.`;

const MESSAGES = {
  aborted: "The run was cancelled.",
  timeout: "The run exceeded its time limit.",
  max_turns: "The run reached its turn limit.",
  max_budget: "The run reached its cost limit.",
  invalid_output: "The model did not return a valid review.",
  model_error: "The model request failed.",
  cli_unavailable:
    "The Claude Code CLI could not run the review. Install it and log in with your subscription.",
  github_not_found: "GitHub resource not found or not accessible.",
  github_forbidden: "GitHub denied access to the resource.",
  github_rate_limited: "GitHub rate limit reached.",
  github_unavailable: "GitHub could not be read.",
} as const;

export interface CliRunRequest {
  args: readonly string[];
  stdin: string;
  env: Record<string, string>;
  cwd: string;
  signal: AbortSignal;
}

export interface CliRunResult {
  /** Exit code, or null when the process was killed or never started. */
  code: number | null;
  stdout: string;
  /** True when the binary could not be started (for example ENOENT). */
  spawnFailed: boolean;
  /** True when the process was killed for exceeding the stdout cap. */
  overflow?: boolean;
}

/** Runs one CLI process; tests replace it. */
export type CliRunner = (req: CliRunRequest) => Promise<CliRunResult>;

export interface ClaudeCliEngineOptions {
  /** Binary name or path (default `PRC_CLAUDE_BIN` or `claude` on PATH). */
  bin?: string;
  runner?: CliRunner;
  maxContextChars?: number;
  /** Run the second-pass critic (always on Haiku) and stamp each comment with its verdict. */
  critic?: boolean;
  /** Drop findings after the review and the critic (see `applyPrecision`). Off by default. */
  precision?: PrecisionOptions;
}

/**
 * Precision settings from the environment: `PRC_MIN_CONFIDENCE` (0-100) drops findings below that
 * confidence and `PRC_CRITIC=1` adds the Haiku critic and drops findings it rejects. Anything
 * else is ignored, so a typo never silences a review.
 */
export function cliPrecisionFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): Pick<ClaudeCliEngineOptions, "critic" | "precision"> {
  const min = Number(env["PRC_MIN_CONFIDENCE"]);
  const hasMin =
    env["PRC_MIN_CONFIDENCE"] !== undefined &&
    env["PRC_MIN_CONFIDENCE"] !== "" &&
    Number.isInteger(min) &&
    min >= 0 &&
    min <= 100;
  const critic = env["PRC_CRITIC"] === "1";
  return {
    ...(critic ? { critic: true } : {}),
    ...(hasMin || critic
      ? {
          precision: {
            ...(hasMin ? { minConfidence: min } : {}),
            ...(critic ? { dropUnsupported: true } : {}),
          },
        }
      : {}),
  };
}

/** The critic is the cheap model whatever the review model is. */
export const CRITIC_MODEL: ModelId = "claude-haiku-5-5";

/** The fields read from `claude -p --output-format json`; anything else is ignored. */
const CliResult = z.object({
  type: z.literal("result"),
  subtype: z.string(),
  is_error: z.boolean(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  total_cost_usd: z.number().nonnegative().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
    })
    .optional(),
});
type CliResult = z.infer<typeof CliResult>;

class RunStop extends Error {
  constructor(
    readonly status: RunStatus,
    readonly code: RunErrorCode,
    readonly userMessage: string,
  ) {
    super("run stopped");
  }
}

function limitStop(limit: LimitKind): RunStop {
  const { status, code } = mapLimitToStatus(limit);
  return new RunStop(status, code, MESSAGES[limit]);
}

function githubStop(e: unknown): RunStop {
  const code = e instanceof GitHubError ? e.code : "network";
  switch (code) {
    case "not_found":
      return new RunStop("failed", "github_not_found", MESSAGES.github_not_found);
    case "forbidden":
      return new RunStop("failed", "github_forbidden", MESSAGES.github_forbidden);
    case "rate_limited":
      return new RunStop("failed", "github_rate_limited", MESSAGES.github_rate_limited);
    default:
      return new RunStop("failed", "github_unavailable", MESSAGES.github_unavailable);
  }
}

function toUsage(raw: CliResult["usage"]): TokenUsage {
  const n = (v: number | undefined): number =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  return {
    inputTokens: n(raw?.input_tokens),
    outputTokens: n(raw?.output_tokens),
    cacheReadTokens: n(raw?.cache_read_input_tokens),
    cacheWriteTokens: n(raw?.cache_creation_input_tokens),
  };
}

function reviewJsonSchema(): string {
  const schema = z.toJSONSchema(ReviewResult, { unrepresentable: "any" }) as Record<
    string,
    unknown
  >;
  delete schema["$schema"];
  // `verdict` is written by the critic, never by the review model.
  const comment = (
    schema["properties"] as Record<string, { items?: { properties?: Record<string, unknown> } }>
  )["comments"]?.items?.properties;
  if (comment) delete comment["verdict"];
  return JSON.stringify(schema);
}

function criticJsonSchema(): string {
  const schema = z.toJSONSchema(CriticOutput, { unrepresentable: "any" }) as Record<
    string,
    unknown
  >;
  delete schema["$schema"];
  return JSON.stringify(schema);
}

function textOf(r: { content?: unknown }): string {
  const parts = Array.isArray(r.content)
    ? (r.content as Array<{ type?: string; text?: string }>)
    : [];
  return parts
    .map((p) => (p.type === "text" && typeof p.text === "string" ? p.text : ""))
    .join("\n");
}

/** The server cursor from a tool result's trusted `meta:` line, if any. */
export function nextCursorOf(text: string): string | undefined {
  const line = text.split("\n").find((l) => l.startsWith("meta: "));
  if (!line) return undefined;
  try {
    const meta = JSON.parse(line.slice(6)) as Record<string, unknown>;
    return typeof meta.nextCursor === "string" ? meta.nextCursor : undefined;
  } catch {
    return undefined;
  }
}

/** The answer from a CLI result: structured output first, else the JSON text (code fences allowed). */
export function answerOf(r: CliResult): unknown {
  if (r.structured_output !== undefined && r.structured_output !== null) return r.structured_output;
  const text = (r.result ?? "").trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(text);
  try {
    return JSON.parse(fenced?.[1] ?? text);
  } catch {
    return text;
  }
}

/** Explicit subprocess environment: no API key, so the CLI uses the logged-in subscription. */
export function buildCliEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
  for (const k of INHERITED_ENV) {
    const v = source[k];
    if (v !== undefined) env[k] = v;
  }
  return env;
}

/** Flags for one headless call: no tools, MCP, settings, slash commands or saved session. */
export function buildCliArgs(model: ModelId, system: string, schema: string): string[] {
  return [
    "-p",
    "--model",
    CLI_MODEL_ALIAS[model],
    "--output-format",
    "json",
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--system-prompt",
    system,
    "--json-schema",
    schema,
  ];
}

/** Default runner: spawns the binary, writes the prompt to stdin, caps output, kills on abort. */
export function spawnRunner(bin: string): CliRunner {
  return (req) =>
    new Promise<CliRunResult>((resolve) => {
      let stdout = "";
      let stderrBytes = 0;
      let settled = false;
      const done = (r: CliRunResult): void => {
        if (settled) return;
        settled = true;
        req.signal.removeEventListener("abort", onAbort);
        resolve(r);
      };
      const child = spawn(bin, [...req.args], {
        cwd: req.cwd,
        env: req.env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let killing = false;
      let overflow = false;
      const onAbort = (): void => {
        if (killing) return;
        killing = true;
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS).unref();
      };
      if (req.signal.aborted) onAbort();
      else req.signal.addEventListener("abort", onAbort, { once: true });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (overflow) return;
        if (stdout.length + chunk.length > MAX_STDOUT_BYTES) {
          overflow = true;
          onAbort();
          return;
        }
        stdout += chunk;
      });
      // stderr is drained but never surfaced: it can echo prompt or account details.
      child.stderr.on("data", (chunk: Buffer) => {
        stderrBytes = Math.min(MAX_STDERR_BYTES, stderrBytes + chunk.length);
      });
      child.on("error", () => done({ code: null, stdout: "", spawnFailed: true }));
      child.on("close", (code) =>
        done({ code, stdout: overflow ? "" : stdout, spawnFailed: false, overflow }),
      );
      child.stdin.on("error", () => undefined);
      child.stdin.end(req.stdin);
    });
}

export function createClaudeCliEngine(options: ClaudeCliEngineOptions = {}): ReviewEngine {
  const runner =
    options.runner ?? spawnRunner(options.bin ?? process.env["PRC_CLAUDE_BIN"] ?? "claude");
  const maxContext = options.maxContextChars ?? MAX_CONTEXT_CHARS;
  return {
    kind: "claude-cli",
    async *run(input: ReviewEngineInput, deps: ReviewEngineDeps): AsyncGenerator<RunEvent> {
      yield* pipeline(input, deps, runner, maxContext, options);
    },
  };
}

async function* pipeline(
  input: ReviewEngineInput,
  deps: ReviewEngineDeps,
  runner: CliRunner,
  maxContext: number,
  options: ClaudeCliEngineOptions,
): AsyncGenerator<RunEvent> {
  const startedAt = Date.now();
  const t = (): number => Math.max(0, Date.now() - startedAt);
  const { limits, model } = input;
  const timeout = AbortSignal.timeout(limits.timeoutMs);
  const signal = AbortSignal.any([input.signal, timeout]);
  const stopError = (): RunStop => limitStop(timeout.aborted ? "timeout" : "aborted");
  const check = (): void => {
    if (signal.aborted) throw stopError();
  };
  const abortable = <T>(p: PromiseLike<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const onAbort = (): void => reject(stopError());
      if (signal.aborted) {
        // Still observe `p`, so its later rejection is never unhandled.
        Promise.resolve(p).catch(() => undefined);
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      Promise.resolve(p).then(
        (v) => {
          signal.removeEventListener("abort", onAbort);
          resolve(v);
        },
        (e: unknown) => {
          signal.removeEventListener("abort", onAbort);
          reject(e instanceof Error ? e : new Error("failed"));
        },
      );
    });

  const requests: TokenUsage[] = [];
  let total: TokenUsage = { ...ZERO_USAGE };
  let cliCostUsd = 0;
  let seq = 0;
  const criticRequests: TokenUsage[] = [];
  const cost = (): number =>
    computeCostUsd(model, requests) + computeCostUsd(CRITIC_MODEL, criticRequests);
  const pending: RunEvent[] = [];
  let root: string | undefined;
  let mcp: Client | undefined;
  let status: RunStatus;
  let errorCode: RunErrorCode | undefined;
  let errorMessage: string | undefined;

  const callCli = async (system: string, prompt: string): Promise<CliResult> => {
    if (requests.length >= limits.maxTurns) throw limitStop("max_turns");
    if (cost() >= limits.maxCostUsd) throw limitStop("max_budget");
    const res = await runner({
      args: buildCliArgs(model, system, reviewJsonSchema()),
      stdin: prompt,
      env: buildCliEnv(),
      cwd: root ?? tmpdir(),
      signal,
    });
    check();
    // Oversized output is a model problem, not a missing CLI.
    if (res.overflow === true) throw new RunStop("failed", "model_error", MESSAGES.model_error);
    if (res.spawnFailed)
      throw new RunStop("failed", "engine_unavailable", MESSAGES.cli_unavailable);
    let parsed: CliResult | null;
    try {
      const r = CliResult.safeParse(JSON.parse(res.stdout));
      parsed = r.success ? r.data : null;
    } catch {
      parsed = null;
    }
    if (parsed === null) {
      // A non-zero exit with no result is a CLI that is missing, logged out or broken.
      throw res.code === 0
        ? new RunStop("failed", "model_error", MESSAGES.model_error)
        : new RunStop("failed", "engine_unavailable", MESSAGES.cli_unavailable);
    }
    const usage = toUsage(parsed.usage);
    requests.push(usage);
    total = addUsage(total, usage);
    cliCostUsd += parsed.total_cost_usd ?? 0;
    pending.push({
      type: "usage",
      t: t(),
      turn: requests.length,
      request: usage,
      total,
      costUsd: cost(),
    });
    if (parsed.subtype === "error_max_turns") throw limitStop("max_turns");
    if (parsed.subtype === "error_max_budget_usd") throw limitStop("max_budget");
    if (parsed.is_error || parsed.subtype !== "success")
      throw new RunStop("failed", "model_error", MESSAGES.model_error);
    return parsed;
  };

  /** Second pass: one Haiku call that judges every finding against the same diff context. */
  const critique = async (result: ReviewResult, context: string): Promise<ReviewResult> => {
    const findings = result.comments.filter((c) => c.severity !== "info");
    if (findings.length === 0) return result;
    if (cost() >= limits.maxCostUsd) return result;
    const res = await runner({
      args: buildCliArgs(CRITIC_MODEL, buildCriticPrompt(), criticJsonSchema()),
      stdin: `${context}\n\n### Findings to check\n${formatFindingsForCritic(result.comments)}\n\nJudge every finding and answer with the JSON object described in the instructions.`,
      env: buildCliEnv(),
      cwd: root ?? tmpdir(),
      signal,
    });
    check();
    if (res.spawnFailed || res.overflow === true) return result;
    let parsed: CliResult | null;
    try {
      const r = CliResult.safeParse(JSON.parse(res.stdout));
      parsed = r.success ? r.data : null;
    } catch {
      parsed = null;
    }
    if (parsed === null) return result;
    const usage = toUsage(parsed.usage);
    criticRequests.push(usage);
    total = addUsage(total, usage);
    cliCostUsd += parsed.total_cost_usd ?? 0;
    if (parsed.is_error || parsed.subtype !== "success") return result;
    const verdicts = CriticOutput.safeParse(answerOf(parsed));
    // A critic that fails to answer never removes findings: the review stands as written.
    return verdicts.success ? applyVerdicts(result, verdicts.data) : result;
  };

  try {
    check();
    yield { type: "status", t: t(), phase: "loading" };
    let files: ChangedFile[];
    try {
      files = await abortable(deps.github.listChangedFiles(input.pr, input.headSha));
    } catch (e) {
      check();
      throw e instanceof RunStop ? e : githubStop(e);
    }
    const diffIndex = buildDiffIndex(files);
    const secretValues = collectSecretValues(files);

    const server = createRepoContextServer({
      github: deps.github,
      pr: input.pr,
      headSha: input.headSha,
    });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "prc-claude-cli-engine", version: "0.1.0" });
    mcp = client;
    await abortable(Promise.all([server.connect(serverSide), client.connect(clientSide)]));

    // Pre-fetch the context the model would otherwise request with tools.
    const sections: string[] = [];
    let budget = maxContext;
    let truncated = false;
    const fetchTool = async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ events: RunEvent[]; text: string }> => {
      seq += 1;
      const mySeq = seq;
      const t0 = Date.now();
      const events: RunEvent[] = [
        { type: "tool.started", t: t(), seq: mySeq, turn: 0, tool: name, input: args },
      ];
      let text: string;
      let ok: boolean;
      try {
        if (!client) throw new Error("not connected");
        const r = await abortable(
          client.callTool({ name, arguments: args }, undefined, { signal }),
        );
        text = textOf(r as { content?: unknown });
        ok = r.isError !== true;
      } catch (e) {
        if (e instanceof RunStop) throw e;
        ok = false;
        text = "The tool failed";
      }
      events.push({
        type: "tool.finished",
        t: t(),
        seq: mySeq,
        ok,
        ...(ok ? {} : { errorCode: "tool_error" }),
        durationMs: Date.now() - t0,
        outputBytes: Buffer.byteLength(text),
        truncated: false,
      });
      return { events, text };
    };
    const add = (name: string, text: string): void => {
      if (text.length > budget) {
        truncated = true;
        text = `${text.slice(0, Math.max(0, budget))}\n[server: output cut at the context limit]`;
      }
      budget -= text.length;
      sections.push(`### Tool result: ${name}\n${text}`);
    };

    const overview = await fetchTool("get_pr_overview", {});
    yield* overview.events;
    add("get_pr_overview", overview.text);
    let cursor: string | undefined;
    for (let page = 0; page < MAX_DIFF_PAGES && budget > 0; page++) {
      const diff = await fetchTool("get_pr_diff", cursor === undefined ? {} : { cursor });
      yield* diff.events;
      add("get_pr_diff", diff.text);
      cursor = nextCursorOf(diff.text);
      if (cursor === undefined) break;
    }
    if (cursor !== undefined) truncated = true;
    check();

    const system = buildSystemPrompt() + RUN_ADDENDUM;
    const prompt = `${sections.join("\n\n")}\n\n${
      truncated ? "Note from the server: the diff above is incomplete (context limit).\n\n" : ""
    }Review this pull request and answer with the JSON object described in the instructions.`;

    root = await mkdtemp(join(tmpdir(), "prc-cli-"));
    yield { type: "status", t: t(), phase: "reviewing" };
    const first = await callCli(system, prompt);
    yield* pending.splice(0);

    yield { type: "status", t: t(), phase: "validating" };
    const outcome = await finalizeReview(
      answerOf(first),
      diffIndex,
      async (repairPrompt) => {
        pending.push({ type: "status", t: t(), phase: "repairing" });
        if (signal.aborted) throw new RepairLimitError(timeout.aborted ? "timeout" : "aborted");
        if (requests.length >= limits.maxTurns) throw new RepairLimitError("max_turns");
        if (cost() >= limits.maxCostUsd) throw new RepairLimitError("max_budget");
        // Stateless CLI: resend the context with the previous answer, then the repair request.
        const previous = JSON.stringify(answerOf(first)).slice(0, 20_000);
        try {
          return answerOf(
            await callCli(
              system,
              `${prompt}\n\nYour previous answer:\n${previous}\n\n${repairPrompt}`,
            ),
          );
        } catch (e) {
          if (
            e instanceof RunStop &&
            (e.code === "timeout" ||
              e.code === "aborted" ||
              e.code === "max_budget" ||
              e.code === "max_turns")
          )
            throw new RepairLimitError(e.code);
          throw e;
        }
      },
      { secretValues },
    );
    yield* pending.splice(0);
    if (outcome.ok) {
      let reviewed: ReviewResult = outcome.result;
      if (options.critic === true) {
        yield { type: "status", t: t(), phase: "validating" };
        reviewed = await critique(reviewed, sections.join("\n\n"));
      }
      if (options.precision !== undefined) reviewed = applyPrecision(reviewed, options.precision);
      yield { type: "result", t: t(), result: reviewed, repaired: outcome.repaired };
      status = "succeeded";
    } else {
      status = outcome.status;
      errorCode = outcome.code;
      errorMessage = MESSAGES[outcome.code];
    }
  } catch (e) {
    const s =
      e instanceof RunStop
        ? e
        : signal.aborted
          ? stopError()
          : new RunStop("failed", "model_error", MESSAGES.model_error);
    status = s.status;
    errorCode = s.code;
    errorMessage = s.userMessage;
  } finally {
    await mcp?.close().catch(() => undefined);
    if (root !== undefined) await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
  yield* pending.splice(0);
  yield {
    type: "run.finished",
    t: t(),
    status,
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(errorMessage !== undefined ? { errorMessage } : {}),
    turns: requests.length,
    usage: total,
    costUsd: cost(),
    ...(requests.length > 0 ? { sdkCostUsd: cliCostUsd } : {}),
  };
}
