import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunEvent } from "@prc/shared";
import { couponEvents } from "@/server/run/testing";
import { encodeSseError, encodeSseEvent, encodeSseHeartbeat } from "@/server/run/sse";
import { initialRunState, runReducer, toolCallsFromDetail, type RunViewState } from "./reducer";
import { useRunStream } from "./use-run-stream";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function reduceAll(events: RunEvent[]): RunViewState {
  return events.reduce<RunViewState>(
    (s, event) => runReducer(s, { type: "event", event }),
    runReducer(initialRunState, { type: "connecting" }),
  );
}

const finished = (over: Partial<Extract<RunEvent, { type: "run.finished" }>> = {}): RunEvent => ({
  type: "run.finished",
  t: 9,
  status: "succeeded",
  turns: 1,
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  costUsd: 0.1,
  ...over,
});

describe("runReducer", () => {
  it("builds the view state from the coupon recording", () => {
    const events = couponEvents();
    const s = reduceAll(events);
    expect(s.phase).toBe("done");
    expect(s.status).toBe("succeeded");
    expect(s.runId).toBe("11111111-1111-4111-8111-111111111111");
    expect(s.partial).toBe(true);
    expect(s.skippedFiles).toEqual(["big.lock"]);
    expect(s.result).not.toBeNull();
    const started = events.filter((e) => e.type === "tool.started").length;
    expect(s.toolCalls).toHaveLength(started);
    expect(s.toolCalls.map((c) => c.seq)).toEqual(
      [...s.toolCalls.map((c) => c.seq)].sort((a, b) => a - b),
    );
    expect(s.toolCalls.every((c) => c.state !== "running")).toBe(true);
    expect(s.toolCalls[0]?.durationMs).toBe(210);
    const lastUsage = events.filter((e) => e.type === "usage").at(-1);
    expect(lastUsage?.type === "usage" && s.costUsd).toBeGreaterThan(0);
  });

  it("replaces cumulative usage instead of adding and computes the cache share", () => {
    const usage = (cacheRead: number): RunEvent => ({
      type: "usage",
      t: 1,
      turn: 1,
      request: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      total: {
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: 0,
      },
      costUsd: 0.5,
    });
    const s = reduceAll([usage(0), usage(100)]);
    expect(s.usage.inputTokens).toBe(100);
    expect(s.costUsd).toBe(0.5);
    expect(s.cacheReadShare).toBe(0.5);
  });

  it("ignores finish for unknown calls, duplicate seq and events after the end", () => {
    const s = reduceAll([
      {
        type: "tool.finished",
        t: 1,
        seq: 9,
        ok: true,
        durationMs: 1,
        outputBytes: 1,
        truncated: false,
      },
      { type: "tool.started", t: 2, seq: 1, turn: 1, tool: "a", input: {} },
      { type: "tool.started", t: 3, seq: 1, turn: 1, tool: "b", input: {} },
      finished(),
      { type: "status", t: 10, phase: "reviewing" },
    ]);
    expect(s.toolCalls.map((c) => c.tool)).toEqual(["a"]);
    expect(s.step).toBeNull();
  });

  it("maps failed finishes to fixed error kinds", () => {
    expect(reduceAll([finished({ status: "timed_out" })]).error?.kind).toBe("timeout");
    expect(reduceAll([finished({ status: "failed", errorCode: "model_error" })]).error?.kind).toBe(
      "model_error",
    );
    expect(reduceAll([finished({ status: "cancelled" })]).error).toBeNull();
  });

  it("builds tool calls from a stored run detail", () => {
    const calls = toolCallsFromDetail({
      toolCalls: [
        {
          seq: 1,
          turn: 1,
          tool: "t",
          input: {},
          ok: false,
          errorCode: "x",
          durationMs: 5,
          outputBytes: 0,
          truncated: false,
          startedAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    expect(calls[0]).toMatchObject({ state: "failed", errorCode: "x", durationMs: 5 });
  });
});

function sseResponse(chunks: string[], status = 200): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
  return new Response(body, { status, headers: { "Content-Type": "text/event-stream" } });
}

describe("useRunStream", () => {
  it("posts the raw input, streams the coupon run and finishes", async () => {
    const fetchMock = vi.fn(async () => {
      const text = [encodeSseHeartbeat(), ...couponEvents().map(encodeSseEvent)].join("");
      // Split mid-frame to exercise chunk boundaries.
      return sseResponse([text.slice(0, 77), text.slice(77)]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useRunStream());
    const byo = ["sk", "-ant-", "test"].join("");
    await act(async () => {
      await result.current.start({ sampleId: "coupon-redemption", keySource: "byo", byoKey: byo });
    });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string)).toMatchObject({ byoKey: byo });
    expect(result.current.state.phase).toBe("done");
    expect(result.current.state.result).not.toBeNull();
  });

  it.each([
    [400, { code: "invalid_request", message: "x" }, "invalid_request"],
    [
      429,
      { code: "budget_exceeded", message: "x", resetAt: "2026-11-29T00:00:00Z" },
      "budget_exceeded",
    ],
  ])("maps HTTP %i to a typed error", async (status, body, kind) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body), { status })),
    );
    const { result } = renderHook(() => useRunStream());
    await act(async () => {
      await result.current.start({ sampleId: "coupon-redemption" });
    });
    expect(result.current.state.error?.kind).toBe(kind);
  });

  it("uses a status fallback for an unparseable error body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>", { status: 429 })),
    );
    const { result } = renderHook(() => useRunStream());
    await act(async () => {
      await result.current.start({ sampleId: "coupon-redemption" });
    });
    expect(result.current.state.error?.kind).toBe("budget_exceeded");
  });

  it("shows a fixed error for a terminal error frame", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([encodeSseError({ code: "internal", message: "secret detail" })]),
      ),
    );
    const { result } = renderHook(() => useRunStream());
    await act(async () => {
      await result.current.start({ sampleId: "coupon-redemption" });
    });
    expect(result.current.state.error?.kind).toBe("internal");
  });

  it("turns malformed frames and early stream ends into fixed errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => sseResponse(['event: status\ndata: {"type":"nope"}\n\n'])),
    );
    const a = renderHook(() => useRunStream());
    await act(async () => {
      await a.result.current.start({ sampleId: "coupon-redemption" });
    });
    expect(a.result.current.state.error?.kind).toBe("invalid_stream");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => sseResponse([encodeSseHeartbeat()])),
    );
    const b = renderHook(() => useRunStream());
    await act(async () => {
      await b.result.current.start({ sampleId: "coupon-redemption" });
    });
    expect(b.result.current.state.error?.kind).toBe("stream_ended");
  });

  it("maps a network failure and aborts on cancel and unmount", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("boom"))),
    );
    const a = renderHook(() => useRunStream());
    await act(async () => {
      await a.result.current.start({ sampleId: "coupon-redemption" });
    });
    expect(a.result.current.state.error?.kind).toBe("network");

    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: RequestInit) => {
        signal = init.signal as AbortSignal;
        return new Promise<Response>((_res, rej) => {
          signal?.addEventListener("abort", () => rej(new DOMException("a", "AbortError")));
        });
      }),
    );
    const b = renderHook(() => useRunStream());
    let p: Promise<void> = Promise.resolve();
    act(() => {
      p = b.result.current.start({ sampleId: "coupon-redemption" });
    });
    await waitFor(() => expect(signal).toBeDefined());
    act(() => b.result.current.cancel());
    await act(async () => p);
    expect(signal?.aborted).toBe(true);
    expect(b.result.current.state.status).toBe("cancelled");

    const c = renderHook(() => useRunStream());
    act(() => {
      void c.result.current.start({ sampleId: "coupon-redemption" });
    });
    await waitFor(() => expect(signal?.aborted).toBe(false));
    const sig = signal;
    c.unmount();
    expect(sig?.aborted).toBe(true);
  });
});
