import Anthropic from "@anthropic-ai/sdk";
import type {
  ContentBlockParam,
  Message,
  MessageCreateParamsNonStreaming,
  MessageParam,
  Tool,
  ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages/messages";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { MAX_RESULT_BYTES, createRepoContextServer } from "@prc/mcp-server";
import {
  GitHubError,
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
import {
  RepairLimitError,
  buildSystemPrompt,
  collectSecretValues,
  finalizeReview,
  mapLimitToStatus,
  type LimitKind,
} from "../core/index.js";
import { ZERO_USAGE, addUsage } from "../usage.js";

/** The six read-only tools the model may call (names registered by `@prc/mcp-server`). */
export const TOOL_ALLOWLIST: readonly string[] = [
  "get_pr_overview",
  "get_pr_diff",
  "get_file_content",
  "find_related_files",
  "get_ownership",
  "get_past_review_comments",
];

/** The part of the Anthropic client the engine uses; tests fake it. */
export interface MessagesClient {
  messages: {
    create(
      params: MessageCreateParamsNonStreaming,
      options?: { signal?: AbortSignal },
    ): PromiseLike<Message>;
  };
}

export interface MessagesEngineOptions {
  /** Builds the client for one run. The default is a real `Anthropic` client with SDK retries off. */
  createClient?: (apiKey: string) => MessagesClient;
  /** Waits before retry 1 and retry 2 (default 1 s, 3 s). */
  backoffMs?: readonly [number, number];
  /** Output tokens allowed per request. */
  maxTokens?: number;
}

const DEFAULT_BACKOFF: readonly [number, number] = [1000, 3000];
const DEFAULT_MAX_TOKENS = 4096;
/** A backstop above the server's own cap plus its wrapper, so it never cuts the closing delimiter. */
const MAX_TOOL_RESULT_CHARS = MAX_RESULT_BYTES + 2_000;
const MAX_INPUT_JSON = 4096;
const USER_PROMPT =
  "Review this pull request. Start with get_pr_overview, read the diff, then answer with the JSON object described in the instructions.";
const CACHE = { type: "ephemeral" } as const;

const MESSAGES: Record<string, string> = {
  max_turns: "The review stopped at the turn limit.",
  max_budget: "The review stopped at the cost limit.",
  timeout: "The review timed out.",
  aborted: "The review was cancelled.",
  invalid_output: "The model did not return a valid review.",
  key_rejected: "The Anthropic API key was rejected.",
  model_rejected: "The model provider rejected the request.",
  model_unavailable: "The model provider is unavailable or rate limited.",
  model_error: "The model request failed.",
  github_not_found: "The pull request could not be found.",
  github_forbidden: "GitHub denied access to the pull request.",
  github_rate_limited: "GitHub rate limit reached.",
  github_unavailable: "Could not load the pull request from GitHub.",
  internal: "The review engine failed unexpectedly.",
};

/** Raised inside the run for a failure that ends it with a fixed code and message. */
class RunFailure extends Error {
  constructor(
    readonly status: RunStatus,
    readonly code: RunErrorCode,
    readonly messageKey: string,
  ) {
    super(messageKey);
  }
}

function safeInt(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function toUsage(m: Message): TokenUsage {
  const u = m.usage;
  return {
    inputTokens: safeInt(u.input_tokens),
    outputTokens: safeInt(u.output_tokens),
    cacheReadTokens: safeInt(u.cache_read_input_tokens),
    cacheWriteTokens: safeInt(u.cache_creation_input_tokens),
  };
}

function statusOf(e: unknown): number | undefined {
  const s = (e as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : undefined;
}

/** Programming errors never get better by waiting; everything else without a status is network. */
function isProgrammingError(e: unknown): boolean {
  return (
    e instanceof TypeError ||
    e instanceof ReferenceError ||
    e instanceof SyntaxError ||
    e instanceof RangeError
  );
}

/** 429, 529, 5xx and network errors (no HTTP status, not a programming error) are retried. */
function isRetryable(e: unknown): boolean {
  const s = statusOf(e);
  if (s === undefined) return !isProgrammingError(e);
  return s === 429 || s === 529 || s >= 500;
}

function githubFailure(e: unknown): RunFailure {
  const code = e instanceof GitHubError ? e.code : undefined;
  switch (code) {
    case "not_found":
      return new RunFailure("failed", "github_not_found", "github_not_found");
    case "forbidden":
      return new RunFailure("failed", "github_forbidden", "github_forbidden");
    case "rate_limited":
      return new RunFailure("failed", "github_rate_limited", "github_rate_limited");
    default:
      return new RunFailure("failed", "github_unavailable", "github_unavailable");
  }
}

function limitFailure(limit: LimitKind): RunFailure {
  const { status, code } = mapLimitToStatus(limit);
  return new RunFailure(status, code, code);
}

/** Rejects when `signal` aborts, even if `p` never settles. */
function abortable<T>(p: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      Promise.resolve(p).catch(() => undefined);
      reject(new Error("aborted"));
      return;
    }
    const onAbort = () => reject(new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(p).then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err instanceof Error ? err : new Error("failed"));
      },
    );
  });
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return abortable(
    new Promise<void>((r) => {
      timer = setTimeout(r, ms);
    }),
    signal,
  ).finally(() => clearTimeout(timer));
}

function textOf(m: Message): string {
  return m.content.map((b) => (b.type === "text" ? b.text : "")).join("");
}

function resultText(r: { content?: unknown }): string {
  const parts = Array.isArray(r.content)
    ? (r.content as Array<{ type?: string; text?: string }>)
    : [];
  const text = parts
    .map((p) => (p.type === "text" && typeof p.text === "string" ? p.text : ""))
    .join("\n");
  return text.length > MAX_TOOL_RESULT_CHARS ? text.slice(0, MAX_TOOL_RESULT_CHARS) : text;
}

function metaTruncated(text: string): boolean {
  const line = text.split("\n").find((l) => l.startsWith("meta: "));
  if (!line) return false;
  try {
    const meta = JSON.parse(line.slice(6)) as Record<string, unknown>;
    return meta.outputTruncated === true || meta.fileTruncated === true;
  } catch {
    return false;
  }
}

/** Keeps the breakpoint on the newest tool result only (tools hold the other one). */
function withLatestBreakpoint(messages: MessageParam[]): void {
  for (const m of messages) {
    if (typeof m.content === "string") continue;
    for (const b of m.content) {
      if (b.type === "tool_result") delete (b as ToolResultBlockParam).cache_control;
    }
  }
  const last = messages[messages.length - 1];
  if (!last || typeof last.content === "string") return;
  const results = last.content.filter((b) => b.type === "tool_result") as ToolResultBlockParam[];
  const tail = results[results.length - 1];
  if (tail) tail.cache_control = CACHE;
}

function boundedInput(input: Record<string, unknown>): Record<string, unknown> {
  try {
    return JSON.stringify(input).length <= MAX_INPUT_JSON ? input : { truncated: true };
  } catch {
    return { truncated: true };
  }
}

async function* runLoop(
  engineOptions: MessagesEngineOptions,
  input: ReviewEngineInput,
  deps: ReviewEngineDeps,
): AsyncGenerator<RunEvent> {
  const started = Date.now();
  const t = () => Date.now() - started;
  const { limits, model } = input;
  const backoff = engineOptions.backoffMs ?? DEFAULT_BACKOFF;

  // One signal for the caller's abort and the wall-clock limit; `timedOut` tells them apart.
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  input.signal.addEventListener("abort", onAbort, { once: true });
  if (input.signal.aborted) controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, limits.timeoutMs);
  const signal = controller.signal;
  const limitKind = (): LimitKind =>
    input.signal.aborted ? "aborted" : timedOut ? "timeout" : "aborted";
  const checkSignal = () => {
    if (signal.aborted) throw limitFailure(limitKind());
  };

  let total: TokenUsage = { ...ZERO_USAGE };
  const requests: TokenUsage[] = [];
  let turns = 0;
  /** Estimated cost of the request in flight; stays set when the run ends before its usage. */
  let inFlightUsd: number | undefined;
  let mcp: Client | undefined;
  let pending: RunEvent[] = [];
  let seq = 0;
  const costSoFar = () => {
    const c = computeCostUsd(model, requests);
    return Number.isFinite(c) && c >= 0 ? c : 0;
  };
  const drain = (): RunEvent[] => {
    const out = pending;
    pending = [];
    return out;
  };
  const finished = (
    status: RunStatus,
    failure?: { code: RunErrorCode; key: string },
  ): RunEvent => ({
    type: "run.finished",
    t: t(),
    status,
    ...(failure
      ? { errorCode: failure.code, errorMessage: MESSAGES[failure.key] ?? MESSAGES.internal }
      : {}),
    turns,
    usage: total,
    costUsd: costSoFar(),
    ...(inFlightUsd === undefined ? {} : { unsettledCostUsd: inFlightUsd }),
  });

  /** One model request with 2 retries (429, 529, 5xx, network); records its usage. */
  const request = async (
    system: string,
    tools: Tool[],
    messages: MessageParam[],
    toolsAllowed: boolean,
    client: MessagesClient,
  ): Promise<Message> => {
    const params: MessageCreateParamsNonStreaming = {
      model,
      max_tokens: engineOptions.maxTokens ?? DEFAULT_MAX_TOKENS,
      system: [{ type: "text", text: system }],
      tools,
      ...(toolsAllowed ? {} : { tool_choice: { type: "none" as const } }),
      messages,
    };
    // High on purpose: three characters per token, all written to the cache, full output allowance.
    const estimate = computeCostUsd(model, [
      {
        ...ZERO_USAGE,
        cacheWriteTokens: Math.ceil(JSON.stringify(params).length / 3),
        outputTokens: params.max_tokens,
      },
    ]);
    for (let attempt = 0; ; attempt++) {
      checkSignal();
      inFlightUsd = Math.min(estimate, limits.maxCostUsd);
      try {
        const res = await abortable(client.messages.create(params, { signal }), signal);
        inFlightUsd = undefined;
        turns += 1;
        const usage = toUsage(res);
        requests.push(usage);
        total = addUsage(total, usage);
        return res;
      } catch (e) {
        // An abort leaves the request unsettled; an error answer means it was refused, not billed.
        checkSignal();
        inFlightUsd = undefined;
        if (e instanceof RunFailure) throw e;
        const status = statusOf(e);
        if (isProgrammingError(e)) throw new RunFailure("failed", "internal", "internal");
        if (!isRetryable(e)) {
          const rejected = status === 401 || status === 403;
          throw new RunFailure(
            "failed",
            "model_error",
            rejected ? "key_rejected" : "model_rejected",
          );
        }
        if (attempt >= 2) throw new RunFailure("failed", "engine_unavailable", "model_unavailable");
        await sleep(backoff[attempt] ?? 0, signal).catch(() => checkSignal());
      }
    }
  };

  /** Next request is refused when it could push the run over the cost cap. */
  const checkBudget = () => {
    const last = requests[requests.length - 1];
    const projected = last ? computeCostUsd(model, [last]) : 0;
    if (costSoFar() + projected > limits.maxCostUsd) throw limitFailure("max_budget");
  };
  const usageEvent = (): RunEvent => ({
    type: "usage",
    t: t(),
    turn: turns,
    request: requests[requests.length - 1] ?? { ...ZERO_USAGE },
    total,
    costUsd: costSoFar(),
  });

  try {
    checkSignal();
    yield { type: "status", t: t(), phase: "loading" };
    let files: ChangedFile[];
    try {
      files = await abortable(deps.github.listChangedFiles(input.pr, input.headSha), signal);
    } catch (e) {
      checkSignal();
      throw githubFailure(e);
    }
    const diffIndex = buildDiffIndex(files);
    const secretValues = collectSecretValues(files);

    const server = createRepoContextServer({
      github: deps.github,
      pr: input.pr,
      headSha: input.headSha,
    });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    mcp = new Client({ name: "prc-messages-engine", version: "0.1.0" });
    await abortable(Promise.all([server.connect(serverSide), mcp.connect(clientSide)]), signal);
    const listed = await abortable(mcp.listTools(), signal);
    const tools: Tool[] = listed.tools
      .filter((tool) => TOOL_ALLOWLIST.includes(tool.name))
      .map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        input_schema: tool.inputSchema as Tool["input_schema"],
      }));
    const last = tools[tools.length - 1];
    if (last) last.cache_control = CACHE;
    const allowed = new Set(tools.map((x) => x.name));

    const client = (engineOptions.createClient ?? defaultClient)(input.apiKey.reveal());
    const system = buildSystemPrompt();
    const messages: MessageParam[] = [{ role: "user", content: USER_PROMPT }];

    yield { type: "status", t: t(), phase: "reviewing" };
    let finalMessage: Message | undefined;
    while (!finalMessage) {
      if (turns >= limits.maxTurns) throw limitFailure("max_turns");
      checkBudget();
      // The last allowed turn must answer, so tools are switched off for it.
      const lastTurn = turns + 1 >= limits.maxTurns;
      const res = await request(system, tools, messages, !lastTurn, client);
      const calls = res.content.filter((b) => b.type === "tool_use");
      if (res.stop_reason !== "tool_use" || calls.length === 0) {
        finalMessage = res;
        yield usageEvent();
        break;
      }
      if (lastTurn) {
        yield usageEvent();
        throw limitFailure("max_turns");
      }
      messages.push({ role: "assistant", content: res.content as ContentBlockParam[] });
      const results: ToolResultBlockParam[] = [];
      for (const call of calls) {
        const args =
          call.input && typeof call.input === "object" && !Array.isArray(call.input)
            ? (call.input as Record<string, unknown>)
            : {};
        if (!allowed.has(call.name)) {
          results.push({
            type: "tool_result",
            tool_use_id: call.id,
            is_error: true,
            content: "Unknown tool.",
          });
          continue;
        }
        seq += 1;
        const mySeq = seq;
        const t0 = Date.now();
        yield {
          type: "tool.started",
          t: t(),
          seq: mySeq,
          turn: turns,
          tool: call.name,
          input: boundedInput(args),
        };
        let text = "";
        let ok = true;
        try {
          const r = await abortable(
            mcp.callTool({ name: call.name, arguments: args }, undefined, { signal }),
            signal,
          );
          text = resultText(r as { content?: unknown });
          ok = r.isError !== true;
        } catch {
          ok = false;
          text = "The tool failed";
        }
        yield {
          type: "tool.finished",
          t: t(),
          seq: mySeq,
          ok,
          ...(ok ? {} : { errorCode: "tool_error" }),
          durationMs: Date.now() - t0,
          outputBytes: Buffer.byteLength(text),
          truncated: metaTruncated(text),
        };
        checkSignal();
        results.push({ type: "tool_result", tool_use_id: call.id, is_error: !ok, content: text });
      }
      messages.push({ role: "user", content: results });
      withLatestBreakpoint(messages);
      // Usage goes out after this turn's tool events.
      yield usageEvent();
    }

    yield { type: "status", t: t(), phase: "validating" };
    const requestRepair = async (prompt: string): Promise<unknown> => {
      pending.push({ type: "status", t: t(), phase: "repairing" });
      if (signal.aborted) throw new RepairLimitError(limitKind());
      if (turns >= limits.maxTurns) throw new RepairLimitError("max_turns");
      try {
        checkBudget();
        const repairMessages: MessageParam[] = [
          ...messages,
          { role: "assistant", content: textOf(finalMessage as Message) || "{}" },
          { role: "user", content: prompt },
        ];
        const res = await request(system, tools, repairMessages, false, client);
        pending.push(usageEvent());
        return textOf(res);
      } catch (e) {
        if (
          e instanceof RunFailure &&
          (e.code === "max_budget" ||
            e.code === "max_turns" ||
            e.code === "timeout" ||
            e.code === "aborted")
        ) {
          throw new RepairLimitError(e.code);
        }
        throw e instanceof Error ? e : new Error("failed");
      }
    };
    const outcome = await finalizeReview(textOf(finalMessage), diffIndex, requestRepair, {
      secretValues,
    });
    for (const e of drain()) yield e;
    if (outcome.ok) {
      yield { type: "result", t: t(), result: outcome.result, repaired: outcome.repaired };
      yield finished("succeeded");
    } else {
      yield finished(outcome.status, { code: outcome.code, key: outcome.code });
    }
  } catch (e) {
    for (const ev of drain()) yield ev;
    if (e instanceof RunFailure) {
      yield finished(e.status, { code: e.code, key: e.messageKey });
    } else if (signal.aborted) {
      const { status, code } = mapLimitToStatus(limitKind());
      yield finished(status, { code, key: code });
    } else {
      yield finished("failed", { code: "internal", key: "internal" });
    }
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener("abort", onAbort);
    if (mcp) await mcp.close().catch(() => undefined);
  }
}

function defaultClient(apiKey: string): MessagesClient {
  return new Anthropic({ apiKey, maxRetries: 0 });
}

/** Messages API tool loop over the same MCP tool handlers (production engine, ADR-027). */
export function createMessagesEngine(options: MessagesEngineOptions = {}): ReviewEngine {
  return {
    kind: "messages",
    run(input, deps) {
      return runLoop(options, input, deps);
    },
  };
}
