import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query, type Options, type Query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { REPO_CONTEXT_SERVER_NAME, TOOLS, createRepoContextServer } from "@prc/mcp-server";
import {
  GitHubError,
  ReviewResult,
  buildDiffIndex,
  computeCostUsd,
  type ChangedFile,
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
  finalizeReview,
  mapLimitToStatus,
  type LimitKind,
} from "../core/index.js";
import { ZERO_USAGE, addUsage } from "../usage.js";

const TOOL_PREFIX = `mcp__${REPO_CONTEXT_SERVER_NAME}__`;
const REGISTERED_TOOLS: ReadonlySet<string> = new Set(TOOLS.map((t) => t.name));
const MAX_TOOL_INPUT_CHARS = 4096;

type ResultMessage = Extract<SDKMessage, { type: "result" }>;

export interface AgentSdkEngineOptions {
  /** Path to the Claude Code binary, for hosts where the SDK cannot locate its own. */
  pathToClaudeCodeExecutable?: string;
}

/** Fixed messages per outcome (`errorMessage`); nothing from upstream is ever copied. */
const MESSAGES = {
  aborted: "The run was cancelled.",
  timeout: "The run exceeded its time limit.",
  max_turns: "The run reached its turn limit.",
  max_budget: "The run reached its cost limit.",
  invalid_output: "The model did not return a valid review.",
  model_error: "The model request failed.",
  key_rejected: "The model provider rejected the API key.",
  invalid_request: "The model provider rejected the request.",
  sdk_start: "The Agent SDK could not run the review.",
  github_not_found: "GitHub resource not found or not accessible.",
  github_forbidden: "GitHub denied access to the resource.",
  github_rate_limited: "GitHub rate limit reached.",
  github_unavailable: "GitHub could not be read.",
} as const;

/** Thrown inside the pipeline to end the run with a classified outcome. */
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

/** A rejected key or a bad request is not retryable; everything else may be. */
function apiErrorStop(httpStatus: number | null | undefined): RunStop {
  if (httpStatus === 401 || httpStatus === 403)
    return new RunStop("failed", "engine_unavailable", MESSAGES.key_rejected);
  if (httpStatus === 400 || httpStatus === 404 || httpStatus === 413 || httpStatus === 422)
    return new RunStop("failed", "invalid_request", MESSAGES.invalid_request);
  return new RunStop("failed", "model_error", MESSAGES.model_error);
}

/** Minimal async queue: the pipeline pushes, the consumer drains until closed. */
class Queue<T> {
  #items: T[] = [];
  #wake: (() => void) | null = null;
  #closed = false;

  push(item: T): void {
    this.#items.push(item);
    this.#wake?.();
  }
  close(): void {
    this.#closed = true;
    this.#wake?.();
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      const item = this.#items.shift();
      if (item !== undefined) {
        yield item;
        continue;
      }
      if (this.#closed) return;
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
      this.#wake = null;
    }
  }
}

interface UserTurn {
  type: "user";
  message: { role: "user"; content: string };
  parent_tool_use_id: null;
}

function userTurn(text: string): UserTurn {
  return { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null };
}

function toUsage(raw: unknown): TokenUsage {
  const u = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const n = (v: unknown): number =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  return {
    inputTokens: n(u["input_tokens"]),
    outputTokens: n(u["output_tokens"]),
    cacheReadTokens: n(u["cache_read_input_tokens"]),
    cacheWriteTokens: n(u["cache_creation_input_tokens"]),
  };
}

function finite(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

function reviewJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(ReviewResult, { unrepresentable: "any" }) as Record<
    string,
    unknown
  >;
  delete schema["$schema"];
  return schema;
}

function boundedInput(input: unknown): Record<string, unknown> {
  const obj =
    typeof input === "object" && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  return JSON.stringify(obj).length <= MAX_TOOL_INPUT_CHARS ? obj : { truncated: true };
}

function contentBytes(content: unknown): number {
  if (typeof content === "string") return Buffer.byteLength(content);
  if (!Array.isArray(content)) return 0;
  let bytes = 0;
  for (const block of content as unknown[]) {
    const text = (block as { text?: unknown } | null)?.text;
    if (typeof text === "string") bytes += Buffer.byteLength(text);
  }
  return bytes;
}

/** Explicit subprocess environment: the model key plus what the binary needs, nothing else. */
function buildEnv(apiKey: string, root: string, configDir: string): Record<string, string> {
  const env: Record<string, string> = {
    ANTHROPIC_API_KEY: apiKey,
    HOME: root,
    CLAUDE_CONFIG_DIR: configDir,
    TMPDIR: root,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
  const path = process.env["PATH"];
  if (path !== undefined) env["PATH"] = path;
  return env;
}

interface PendingTool {
  seq: number;
  turn: number;
  startedAt: number;
}

/**
 * Agent SDK engine (local, CI and eval runtime). The SDK runs as a subprocess with no built-in
 * tools; the only tools are the in-process `repo-context` server, so the GitHub token never
 * leaves this process.
 */
export function createAgentSdkEngine(options: AgentSdkEngineOptions = {}): ReviewEngine {
  return {
    kind: "agent-sdk",
    async *run(input: ReviewEngineInput, deps: ReviewEngineDeps): AsyncGenerator<RunEvent> {
      const events = new Queue<RunEvent>();
      const stop = new AbortController();
      const onAbort = (): void => stop.abort();
      if (input.signal.aborted) onAbort();
      else input.signal.addEventListener("abort", onAbort, { once: true });
      const done = pipeline(input, deps, options, stop, (e) => events.push(e)).finally(() =>
        events.close(),
      );
      try {
        yield* events;
      } finally {
        stop.abort();
        input.signal.removeEventListener("abort", onAbort);
        await done;
      }
    },
  };
}

async function pipeline(
  input: ReviewEngineInput,
  deps: ReviewEngineDeps,
  engineOptions: AgentSdkEngineOptions,
  stop: AbortController,
  emit: (e: RunEvent) => void,
): Promise<void> {
  const startedAt = Date.now();
  const t = (): number => Math.max(0, Date.now() - startedAt);
  const { limits } = input;

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stop.abort();
  }, limits.timeoutMs);
  const stopError = (): RunStop => limitStop(timedOut ? "timeout" : "aborted");
  const aborted = new Promise<never>((_, reject) => {
    if (stop.signal.aborted) reject(stopError());
    else stop.signal.addEventListener("abort", () => reject(stopError()), { once: true });
  });
  aborted.catch(() => undefined);
  const guard = <T>(p: Promise<T>): Promise<T> => Promise.race([p, aborted]);

  let total: TokenUsage = { ...ZERO_USAGE };
  const requests: TokenUsage[] = [];
  let turns = 0;
  let sdkCostUsd: number | undefined;
  /** A prompt was sent and its result message has not arrived. */
  let awaitingResult = false;
  let seq = 0;
  const pending = new Map<string, PendingTool>();
  let current: { id: string; usage: TokenUsage; no: number } | null = null;
  const cost = (): number => computeCostUsd(input.model, requests);

  const closePending = (turn?: number): void => {
    for (const [id, p] of pending) {
      if (turn !== undefined && p.turn !== turn) continue;
      pending.delete(id);
      emit({
        type: "tool.finished",
        t: t(),
        seq: p.seq,
        ok: false,
        errorCode: "interrupted",
        durationMs: Math.max(0, Date.now() - p.startedAt),
        outputBytes: 0,
        truncated: false,
      });
    }
  };
  /** Emits a finished model request after that turn's tool events, never before. */
  const flushTurn = (): void => {
    if (!current) return;
    const turn = current;
    current = null;
    closePending(turn.no);
    turns += 1;
    requests.push(turn.usage);
    total = addUsage(total, turn.usage);
    emit({ type: "usage", t: t(), turn: turn.no, request: turn.usage, total, costUsd: cost() });
  };

  let root: string | undefined;
  let q: Query | undefined;
  const prompts = new Queue<UserTurn>();
  let status: RunStatus;
  let errorCode: RunErrorCode | undefined;
  let errorMessage: string | undefined;

  const readTurn = async (): Promise<ResultMessage> => {
    const it = q;
    if (!it) throw new RunStop("failed", "internal", MESSAGES.sdk_start);
    for (;;) {
      const next = await guard(it.next());
      if (next.done) throw new RunStop("failed", "model_error", MESSAGES.model_error);
      const m = next.value;
      if (m.type === "assistant" && m.parent_tool_use_id === null) {
        const id = m.message.id;
        if (current && current.id !== id) {
          flushTurn();
          if (cost() >= limits.maxCostUsd) throw limitStop("max_budget");
        }
        current ??= { id, usage: { ...ZERO_USAGE }, no: turns + 1 };
        current.usage = toUsage(m.message.usage);
        const blocks: unknown[] = Array.isArray(m.message.content) ? m.message.content : [];
        for (const raw of blocks) {
          const b = raw as { type?: string; id?: string; name?: string; input?: unknown };
          if (b.type !== "tool_use" || typeof b.id !== "string" || typeof b.name !== "string")
            continue;
          const name = b.name.startsWith(TOOL_PREFIX) ? b.name.slice(TOOL_PREFIX.length) : "";
          // The SDK's own structured-output tool and anything unregistered are not reported.
          if (!REGISTERED_TOOLS.has(name) || pending.has(b.id)) continue;
          seq += 1;
          pending.set(b.id, { seq, turn: current.no, startedAt: Date.now() });
          emit({
            type: "tool.started",
            t: t(),
            seq,
            turn: current.no,
            tool: name,
            input: boundedInput(b.input),
          });
        }
      } else if (m.type === "user" && m.parent_tool_use_id === null) {
        const blocks: unknown[] = Array.isArray(m.message.content) ? m.message.content : [];
        for (const raw of blocks) {
          const b = raw as {
            type?: string;
            tool_use_id?: string;
            is_error?: boolean;
            content?: unknown;
          };
          if (b.type !== "tool_result" || typeof b.tool_use_id !== "string") continue;
          const p = pending.get(b.tool_use_id);
          if (!p) continue;
          pending.delete(b.tool_use_id);
          const failed = b.is_error === true;
          emit({
            type: "tool.finished",
            t: t(),
            seq: p.seq,
            ok: !failed,
            ...(failed ? { errorCode: "tool_error" } : {}),
            durationMs: Math.max(0, Date.now() - p.startedAt),
            outputBytes: contentBytes(b.content),
            truncated: false,
          });
        }
      } else if (m.type === "result") {
        flushTurn();
        awaitingResult = false;
        sdkCostUsd = finite(m.total_cost_usd);
        return m;
      }
    }
  };

  /** Classifies an SDK result that is not a usable answer. */
  const stopFor = (r: ResultMessage): RunStop | null => {
    if (r.subtype === "error_max_turns") return limitStop("max_turns");
    if (r.subtype === "error_max_budget_usd") return limitStop("max_budget");
    if (r.subtype === "error_max_structured_output_retries")
      return new RunStop("invalid_output", "invalid_output", MESSAGES.invalid_output);
    if (r.subtype === "error_during_execution")
      return new RunStop("failed", "model_error", MESSAGES.model_error);
    if (r.is_error)
      return apiErrorStop((r as { api_error_status?: number | null }).api_error_status);
    return null;
  };
  const answerOf = (r: ResultMessage): unknown =>
    r.subtype === "success" ? (r.structured_output ?? r.result) : undefined;

  try {
    emit({ type: "status", t: t(), phase: "loading" });
    let files: ChangedFile[];
    try {
      files = await guard(deps.github.listChangedFiles(input.pr, input.headSha));
    } catch (e) {
      throw e instanceof RunStop ? e : githubStop(e);
    }
    const diffIndex = buildDiffIndex(files);
    const secretValues = collectSecretValues(files);

    root = await mkdtemp(join(tmpdir(), "prc-sdk-"));
    const cwd = join(root, "cwd");
    const configDir = join(root, "config");
    await mkdir(cwd);
    await mkdir(configDir);
    if (stop.signal.aborted) throw stopError();

    const server = createRepoContextServer({
      github: deps.github,
      pr: input.pr,
      headSha: input.headSha,
    });
    const sdkOptions: Options = {
      model: input.model,
      systemPrompt: buildSystemPrompt(),
      tools: [],
      allowedTools: [...REGISTERED_TOOLS].map((n) => `${TOOL_PREFIX}${n}`),
      disallowedTools: ["Bash", "Edit", "Write", "WebFetch", "WebSearch"],
      permissionMode: "dontAsk",
      mcpServers: {
        [REPO_CONTEXT_SERVER_NAME]: {
          type: "sdk",
          name: REPO_CONTEXT_SERVER_NAME,
          instance: server,
        },
      },
      strictMcpConfig: true,
      settingSources: [],
      persistSession: false,
      cwd,
      env: buildEnv(input.apiKey.reveal(), root, configDir),
      maxTurns: limits.maxTurns,
      maxBudgetUsd: limits.maxCostUsd,
      outputFormat: { type: "json_schema", schema: reviewJsonSchema() },
      abortController: stop,
      ...(engineOptions.pathToClaudeCodeExecutable !== undefined
        ? { pathToClaudeCodeExecutable: engineOptions.pathToClaudeCodeExecutable }
        : {}),
    };
    try {
      // Streaming input keeps one process alive, so the repair turn works without a saved session.
      q = query({ prompt: prompts, options: sdkOptions });
    } catch {
      throw new RunStop("failed", "engine_unavailable", MESSAGES.sdk_start);
    }
    awaitingResult = true;
    prompts.push(
      userTurn(
        "Review this pull request using the tools, then answer with the JSON review object.",
      ),
    );
    emit({ type: "status", t: t(), phase: "reviewing" });

    const first = await readTurn();
    const firstStop = stopFor(first);
    if (firstStop) throw firstStop;

    emit({ type: "status", t: t(), phase: "validating" });
    const outcome = await guard(
      finalizeReview(
        answerOf(first),
        diffIndex,
        async (prompt) => {
          if (stop.signal.aborted) throw new RepairLimitError(timedOut ? "timeout" : "aborted");
          if (turns >= limits.maxTurns) throw new RepairLimitError("max_turns");
          if (cost() >= limits.maxCostUsd) throw new RepairLimitError("max_budget");
          emit({ type: "status", t: t(), phase: "repairing" });
          awaitingResult = true;
          prompts.push(userTurn(prompt));
          let r: ResultMessage;
          try {
            r = await readTurn();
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
          if (r.subtype === "error_max_turns") throw new RepairLimitError("max_turns");
          if (r.subtype === "error_max_budget_usd") throw new RepairLimitError("max_budget");
          if (r.subtype !== "success" || r.is_error) throw new Error("repair failed");
          return answerOf(r);
        },
        { secretValues },
      ),
    );
    if (outcome.ok) {
      emit({ type: "result", t: t(), result: outcome.result, repaired: outcome.repaired });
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
        : stop.signal.aborted
          ? stopError()
          : new RunStop("failed", "model_error", MESSAGES.model_error);
    status = s.status;
    errorCode = s.code;
    errorMessage = s.userMessage;
  } finally {
    clearTimeout(timer);
    prompts.close();
    try {
      q?.close();
    } catch {
      // closing a finished query can throw; there is nothing to report
    }
    if (root !== undefined) await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }

  flushTurn();
  closePending();
  // Cut off while the SDK was working: assume one more request like the last one, or the whole cap
  // when no request has reported its size yet.
  const lastRequest = requests[requests.length - 1];
  const unsettledCostUsd =
    awaitingResult && (status === "cancelled" || status === "timed_out")
      ? Math.min(
          lastRequest ? computeCostUsd(input.model, [lastRequest]) : limits.maxCostUsd,
          limits.maxCostUsd,
        )
      : undefined;
  emit({
    type: "run.finished",
    t: t(),
    status,
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(errorMessage !== undefined ? { errorMessage } : {}),
    turns,
    usage: total,
    costUsd: cost(),
    ...(sdkCostUsd !== undefined ? { sdkCostUsd } : {}),
    ...(unsettledCostUsd !== undefined ? { unsettledCostUsd } : {}),
  });
}
