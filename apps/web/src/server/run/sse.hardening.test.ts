import type { ReviewComment, RunEvent } from "@prc/shared";
import { afterEach, expect, it, vi } from "vitest";
import {
  MAX_SSE_DATA_CHARS,
  SseFrameError,
  SseParser,
  encodeSseError,
  encodeSseEvent,
  toSseStream,
} from "./sse";

afterEach(() => vi.useRealTimers());

it("frames the largest valid result and the parser accepts it", () => {
  const worst = "\u0001"; // escapes to 6 units
  const comment: ReviewComment = {
    path: worst.repeat(1024),
    line: 1,
    severity: "major",
    category: "bug",
    title: worst.repeat(120),
    body: worst.repeat(4000),
    suggestion: worst.repeat(4000),
  };
  const e: RunEvent = {
    type: "result",
    t: 1,
    repaired: false,
    result: {
      summary: worst.repeat(2000),
      riskScore: 50,
      comments: Array.from({ length: 50 }, () => comment),
    },
  };
  const frame = encodeSseEvent(e);
  expect(frame.length).toBeLessThan(MAX_SSE_DATA_CHARS);
  const [m] = new SseParser().push(frame);
  expect(m).toEqual({ kind: "event", event: e });
});

it("rejects an unknown event type before it reaches the event line", () => {
  const evil = { type: "status\n\nevent: error", t: 1, phase: "loading" } as unknown as RunEvent;
  expect(() => encodeSseEvent(evil)).toThrow(SseFrameError);
});

it("validates error frames", () => {
  const long = JSON.stringify({ code: "x".repeat(1050), message: "m" });
  expect(() => new SseParser().push(`event: error\ndata: ${long}\n\n`)).toThrow("malformed");
  const bad = JSON.stringify({ code: "internal", message: "m".repeat(1001) });
  expect(() => new SseParser().push(`event: error\ndata: ${bad}\n\n`)).toThrow("malformed");
  expect(new SseParser().push(encodeSseError({ code: "internal", message: "ok" }))).toHaveLength(1);
});

it("keeps a trailing CR waiting for its LF across an empty chunk", () => {
  const p = new SseParser();
  const json = JSON.stringify({ type: "status", t: 1, phase: "loading" });
  expect(p.push(`event: status\r\ndata: ${json}\r`)).toEqual([]); // CR may be half a CRLF
  expect(p.push("")).toEqual([]);
  expect(p.push("\n")).toEqual([]); // the LF completes the line; it is not a blank line
  expect(p.push("\r\n")).toEqual([
    { kind: "event", event: { type: "status", t: 1, phase: "loading" } },
  ]);
});

it("cancel returns the iterator.return promise and leaves no timer behind", async () => {
  vi.useFakeTimers();
  let closed = false;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  async function* source(): AsyncGenerator<RunEvent> {
    try {
      await gate;
      yield { type: "status", t: 1, phase: "loading" };
    } finally {
      closed = true;
    }
  }
  const reader = toSseStream(source()).getReader();
  await reader.read(); // preamble
  const pendingRead = reader.read(); // pull is now waiting with a heartbeat timer
  await vi.advanceTimersByTimeAsync(1);
  expect(vi.getTimerCount()).toBe(1);
  const cancelled = reader.cancel();
  release();
  await cancelled;
  await pendingRead;
  expect(vi.getTimerCount()).toBe(0);
  expect(closed).toBe(true);
});

it("does not enqueue after a cancel that raced a pending read", async () => {
  async function* source(): AsyncGenerator<RunEvent> {
    await new Promise((r) => setTimeout(r, 10));
    yield { type: "status", t: 1, phase: "loading" };
  }
  const reader = toSseStream(source()).getReader();
  await reader.read();
  const read = reader.read();
  await reader.cancel();
  expect((await read).done).toBe(true);
});
