import { ApiError, RunEvent } from "@prc/shared";

/**
 * Wire format (ADR-016), shared by `POST /api/runs` (T21) and the client parser (T22):
 *
 *   event: <RunEvent type>\ndata: <one-line JSON RunEvent>\n\n
 *   event: error\ndata: {"code": ..., "message": ...}\n\n     (terminal, fixed messages only)
 *   : <comment>\n\n                                              (heartbeat, ignored by parsers)
 *
 * `JSON.stringify` escapes every newline inside strings, so event content can never end a frame or
 * start a new field; U+2028/2029 are escaped as well for consumers that treat them as breaks.
 */
export const SSE_HEARTBEAT_MS = 15_000;
/**
 * Largest single frame in either direction, in UTF-16 code units of the data line. Sized from the
 * schema caps of the biggest valid event (`result`: 50 comments of body 4000, suggestion 4000,
 * title 120 and a path of up to 1024) plus a 2000-char summary, with every character escaped to
 * 6 units (`\u00XX`) as the worst case.
 */
const ESCAPED = 6;
export const MAX_SSE_DATA_CHARS =
  50 * (ESCAPED * (4000 + 4000 + 120 + 1024) + 400) + ESCAPED * 2000 + 4000;

const EVENT_TYPES: ReadonlySet<string> = new Set(RunEvent.options.map((o) => o.shape.type.value));
const ErrorFrame = ApiError.pick({ code: true, message: true });

export const SSE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

export type SseStreamError = Pick<ApiError, "code" | "message">;

export type SseMessage =
  { kind: "event"; event: RunEvent } | { kind: "error"; error: SseStreamError };

export class SseFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SseFrameError";
  }
}

const encoder = new TextEncoder();

function jsonLine(value: unknown): string {
  const json = JSON.stringify(value)
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
  if (json.length > MAX_SSE_DATA_CHARS) throw new SseFrameError("SSE event is too large");
  return json;
}

/** One framed event. Throws `SseFrameError` when it exceeds `MAX_SSE_DATA_CHARS`. */
export function encodeSseEvent(event: RunEvent): string {
  // The type goes on the `event:` line unescaped, so only known discriminators may reach it.
  if (!EVENT_TYPES.has(event.type)) throw new SseFrameError("Unknown SSE event type");
  return `event: ${event.type}\ndata: ${jsonLine(event)}\n\n`;
}

export function encodeSseError(error: SseStreamError): string {
  return `event: error\ndata: ${jsonLine({ code: error.code, message: error.message })}\n\n`;
}

export function encodeSseHeartbeat(): string {
  return ": keepalive\n\n";
}

const STREAM_FAILED: SseStreamError = {
  code: "internal",
  message: "The run stream failed.",
};

export interface SseStreamOptions {
  heartbeatMs?: number;
  /** Called once when the consumer cancels (client disconnect); abort the engine here. */
  onCancel?: () => void;
}

/**
 * Turns run events into a `text/event-stream` body. Heartbeats go out while the source is quiet;
 * cancelling the stream calls `onCancel` and returns the source iterator. A source that throws, or
 * an event that cannot be framed, ends the stream with a fixed `error` frame (never error text).
 */
export function toSseStream(
  events: AsyncIterable<RunEvent>,
  options: SseStreamOptions = {},
): ReadableStream<Uint8Array> {
  const heartbeatMs = options.heartbeatMs ?? SSE_HEARTBEAT_MS;
  const iterator = events[Symbol.asyncIterator]();
  let pending: Promise<IteratorResult<RunEvent>> | undefined;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    done = true;
    clearTimeout(timer);
  };

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controller.enqueue(encoder.encode(encodeSseHeartbeat()));
      },
      async pull(controller) {
        if (done) return;
        pending ??= iterator.next();
        const beat = new Promise<"beat">((resolve) => {
          timer = setTimeout(() => resolve("beat"), heartbeatMs);
        });
        let step: IteratorResult<RunEvent> | "beat";
        try {
          step = await Promise.race([pending, beat]);
        } catch {
          stop();
          controller.enqueue(encoder.encode(encodeSseError(STREAM_FAILED)));
          controller.close();
          return;
        }
        clearTimeout(timer);
        if (done) return;
        if (step === "beat") {
          controller.enqueue(encoder.encode(encodeSseHeartbeat()));
          return;
        }
        pending = undefined;
        if (step.done) {
          stop();
          controller.close();
          return;
        }
        try {
          controller.enqueue(encoder.encode(encodeSseEvent(step.value)));
        } catch {
          stop();
          controller.enqueue(encoder.encode(encodeSseError(STREAM_FAILED)));
          controller.close();
          void Promise.resolve(iterator.return?.()).catch(() => {});
        }
      },
      cancel() {
        stop();
        options.onCancel?.();
        return Promise.resolve(iterator.return?.())
          .then(() => undefined)
          .catch(() => undefined);
      },
    },
    { highWaterMark: 0 },
  );
}

/**
 * Incremental parser: `push` text chunks, get complete messages. Handles CRLF, CR and LF, frames
 * split across chunks, multi-line `data`, comments and unknown fields. Throws `SseFrameError`
 * (fixed message) on an oversized frame or a frame that is not a valid RunEvent / error.
 */
export class SseParser {
  private buf = "";
  private event = "";
  private data: string[] = [];
  private dataChars = 0;
  private skipLf = false;

  push(chunk: string): SseMessage[] {
    const out: SseMessage[] = [];
    // An empty chunk carries no bytes, so it must not forget a CR that is waiting for its LF.
    if (chunk === "") return [];
    let text = this.buf + chunk;
    if (this.skipLf && text.startsWith("\n")) text = text.slice(1);
    this.skipLf = false;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c !== 10 && c !== 13) continue;
      this.line(text.slice(start, i), out);
      if (c === 13) {
        if (text.charCodeAt(i + 1) === 10) i++;
        else if (i + 1 >= text.length) this.skipLf = true;
      }
      start = i + 1;
    }
    this.buf = text.slice(start);
    if (this.buf.length > MAX_SSE_DATA_CHARS + 64) throw new SseFrameError("SSE line is too large");
    return out;
  }

  private line(line: string, out: SseMessage[]): void {
    if (line === "") {
      const message = this.dispatch();
      if (message) out.push(message);
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.event = value;
    else if (field === "data") {
      this.dataChars += value.length + 1;
      if (this.dataChars > MAX_SSE_DATA_CHARS) throw new SseFrameError("SSE event is too large");
      this.data.push(value);
    }
  }

  private dispatch(): SseMessage | null {
    const event = this.event;
    const data = this.data;
    this.event = "";
    this.data = [];
    this.dataChars = 0;
    if (data.length === 0) return null;
    let json: unknown;
    try {
      json = JSON.parse(data.join("\n"));
    } catch {
      throw new SseFrameError("SSE frame is not valid JSON");
    }
    if (event === "error") {
      const e = ErrorFrame.safeParse(json);
      if (!e.success) throw new SseFrameError("SSE error frame is malformed");
      return { kind: "error", error: e.data };
    }
    const parsed = RunEvent.safeParse(json);
    if (!parsed.success) throw new SseFrameError("SSE frame is not a valid run event");
    return { kind: "event", event: parsed.data };
  }
}

/** Decodes a byte stream (a `fetch` body) into messages. */
export async function* decodeSse(
  body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
): AsyncGenerator<SseMessage, void, undefined> {
  const parser = new SseParser();
  const decoder = new TextDecoder();
  const chunks: AsyncIterable<Uint8Array> =
    Symbol.asyncIterator in body ? body : readerIterable(body);
  for await (const chunk of chunks) {
    yield* parser.push(decoder.decode(chunk, { stream: true }));
  }
  yield* parser.push(decoder.decode());
}

async function* readerIterable(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array, void, undefined> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) return;
      yield r.value;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
