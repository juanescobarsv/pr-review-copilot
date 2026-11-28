import type { RunEvent } from "@prc/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_SSE_DATA_CHARS,
  SseFrameError,
  SseParser,
  decodeSse,
  encodeSseError,
  encodeSseEvent,
  toSseStream,
} from "./sse";
import { collect, couponEvents, from } from "./testing";

afterEach(() => vi.useRealTimers());

const text = async (s: ReadableStream<Uint8Array>) => {
  const chunks: string[] = [];
  const dec = new TextDecoder();
  for await (const c of s as unknown as AsyncIterable<Uint8Array>) chunks.push(dec.decode(c));
  return chunks.join("");
};

describe("encoding", () => {
  it("round-trips every event of the coupon run", async () => {
    const events = couponEvents();
    const body = await text(toSseStream(from(events)));
    const bytes = new TextEncoder().encode(body);
    const got = (await collect(decodeSse(from([bytes])))).map((m) =>
      m.kind === "event" ? m.event : null,
    );
    expect(got).toEqual(events);
    expect(body.split("\n").filter((l) => l.startsWith("data: "))).toHaveLength(events.length);
  });

  it("cannot be broken by newlines or separators in strings", () => {
    const evil = "a\n\nevent: error\ndata: {}\r\n\r\nb\u2028c\u2029";
    const e: RunEvent = { type: "status", t: 1, phase: "loading", message: evil };
    const frame = encodeSseEvent(e);
    expect(frame.match(/\n\n/g)).toHaveLength(1);
    expect(frame.split("\n")).toHaveLength(4);
    expect(frame).not.toMatch(/[\r\u2028\u2029]/);
    const msgs = new SseParser().push(frame);
    expect(msgs).toEqual([{ kind: "event", event: e }]);
  });

  it("rejects oversized events", () => {
    const big = "x".repeat(MAX_SSE_DATA_CHARS);
    const e: RunEvent = { type: "status", t: 1, phase: "loading", message: big };
    expect(() => encodeSseEvent(e)).toThrow(SseFrameError);
  });

  it("emits a fixed error frame when an event cannot be framed or the source throws", async () => {
    const big: RunEvent = {
      type: "tool.started",
      t: 1,
      seq: 0,
      turn: 0,
      tool: "t",
      input: {},
    };
    const bad = { ...big, tool: "x".repeat(MAX_SSE_DATA_CHARS) } as RunEvent;
    const out = await text(toSseStream(from([bad, big])));
    expect(out).toContain("event: error");
    expect(out).not.toContain("xxxx");
    expect(out.match(/event: tool.started/g)).toBeNull();

    async function* boom(): AsyncGenerator<RunEvent> {
      yield* [];
      throw new Error("SELECT secret FROM keys");
    }
    const out2 = await text(toSseStream(boom()));
    expect(out2).toContain("The run stream failed.");
    expect(out2).not.toContain("SELECT");
    expect(encodeSseError({ code: "internal", message: "m" })).toContain("event: error");
  });
});

describe("parser", () => {
  const frame = encodeSseEvent({ type: "status", t: 1, phase: "reviewing" });

  it("handles CRLF, CR, split chunks and comments", () => {
    for (const nl of ["\r\n", "\r", "\n"]) {
      const p = new SseParser();
      const wire = `: hi${nl}${nl}` + frame.replaceAll("\n", nl);
      const got = [...wire].flatMap((ch) => p.push(ch));
      expect(got).toHaveLength(1);
    }
  });

  it("joins multi-line data and rejects garbage with fixed messages", () => {
    const got = new SseParser().push(
      'event: status\ndata: {"type":"status","t":1,\ndata: "phase":"loading"}\n\n',
    );
    expect(got).toEqual([{ kind: "event", event: { type: "status", t: 1, phase: "loading" } }]);
    expect(() => new SseParser().push("data: nope\n\n")).toThrow("not valid JSON");
    expect(() => new SseParser().push('data: {"type":"zzz"}\n\n')).toThrow("not a valid run event");
    expect(() =>
      new SseParser().push("data: " + "x".repeat(MAX_SSE_DATA_CHARS + 1) + "\n"),
    ).toThrow(SseFrameError);
    expect(() => new SseParser().push("x".repeat(MAX_SSE_DATA_CHARS + 100))).toThrow(SseFrameError);
  });

  it("decodes error frames", () => {
    const [m] = new SseParser().push(encodeSseError({ code: "timeout", message: "late" }));
    expect(m).toEqual({ kind: "error", error: { code: "timeout", message: "late" } });
  });
});

describe("toSseStream", () => {
  it("sends a heartbeat comment every 15 s while the source is quiet", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    async function* slow(): AsyncGenerator<RunEvent> {
      await gate;
      yield { type: "status", t: 1, phase: "loading" };
    }
    const reader = toSseStream(slow()).getReader();
    const dec = new TextDecoder();
    const read = async () => dec.decode((await reader.read()).value);
    expect(await read()).toBe(": keepalive\n\n"); // preamble
    const beat = read();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await beat).toBe(": keepalive\n\n");
    const beat2 = read();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await beat2).toBe(": keepalive\n\n");
    release();
    const next = read();
    await vi.advanceTimersByTimeAsync(0);
    expect(await next).toContain("event: status");
    expect((await reader.read()).done).toBe(true);
  });

  it("aborts the source iterator and calls onCancel when cancelled", async () => {
    let closed = false;
    async function* source(): AsyncGenerator<RunEvent> {
      try {
        yield { type: "status", t: 1, phase: "loading" };
        yield { type: "status", t: 2, phase: "reviewing" };
      } finally {
        closed = true;
      }
    }
    const onCancel = vi.fn();
    const reader = toSseStream(source(), { onCancel }).getReader();
    await reader.read(); // preamble
    await reader.read(); // first event
    await reader.cancel();
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
