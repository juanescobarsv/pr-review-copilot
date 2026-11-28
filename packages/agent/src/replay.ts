import type {
  ModelId,
  PullRequestRef,
  ReviewEngine,
  ReviewEngineDeps,
  ReviewEngineInput,
  RunEvent,
  RunErrorCode,
  RunStatus,
  TokenUsage,
} from "@prc/shared";
import { CaseId } from "@prc/shared";
import { Recording } from "./recording.js";
import { ZERO_USAGE } from "./usage.js";

/** What a resolver may see: never the API key, the signal or the GitHub port. */
export interface RecordingRequest {
  pr: PullRequestRef;
  headSha: string;
  model: ModelId;
  sampleId?: string;
}

/** A recording, or a resolver returning one (`null`/`undefined`: no recording for this request). */
export type RecordingSource =
  | Recording
  | ((
      request: RecordingRequest,
    ) => Recording | null | undefined | Promise<Recording | null | undefined>);

export interface ReplayOptions {
  /** Playback speed: 1 keeps the recorded timing, 2 is twice as fast, 0 means no delay. */
  speed?: number;
  /** Passed to the resolver. */
  sampleId?: string;
}

export const MIN_SPEED = 0.1;
export const MAX_SPEED = 100;

/** Resolves after `ms`, or early when `signal` aborts. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Fixed public messages: error text from resolvers or recordings never reaches an event. */
const MESSAGES = {
  aborted: "Run aborted.",
  timeout: "Run timed out.",
  unavailable: "No recording is available for this run.",
  invalid: "The recording is invalid.",
  failed: "Replay failed.",
} as const;

function terminal(
  t: number,
  status: RunStatus,
  errorCode: RunErrorCode,
  errorMessage: string,
  turns: number,
  usage: TokenUsage,
  costUsd: number,
): RunEvent {
  return {
    type: "run.finished",
    t,
    status,
    errorCode,
    errorMessage,
    turns,
    usage: { ...usage },
    costUsd,
  };
}

/** Replays a recording's engine-level events in order; ignores the API key and the GitHub port. */
export class ReplayEngine implements ReviewEngine {
  readonly kind = "replay" as const;
  readonly #source: RecordingSource;
  readonly #speed: number;
  readonly #sampleId: string | undefined;

  constructor(source: RecordingSource, options: ReplayOptions = {}) {
    const speed = options.speed ?? 0;
    if (!Number.isFinite(speed) || speed < 0) throw new RangeError("speed must be >= 0");
    this.#source = source;
    this.#speed = speed === 0 ? 0 : Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
    this.#sampleId = options.sampleId === undefined ? undefined : CaseId.parse(options.sampleId);
  }

  async *run(input: ReviewEngineInput, deps?: ReviewEngineDeps): AsyncGenerator<RunEvent> {
    void deps; // replay never touches GitHub or the API key
    const started = Date.now();
    let lastT = 0;
    let turns = 0;
    let usage: TokenUsage = ZERO_USAGE;
    let costUsd = 0;
    const end = (status: RunStatus, code: RunErrorCode, message: string) =>
      terminal(lastT, status, code, message, turns, usage, costUsd);
    try {
      const deadline = started + input.limits.timeoutMs;
      const raw = await (typeof this.#source === "function"
        ? this.#source({
            pr: { ...input.pr },
            headSha: input.headSha,
            model: input.model,
            sampleId: this.#sampleId,
          })
        : this.#source);
      if (raw === null || raw === undefined) {
        return yield end("failed", "engine_unavailable", MESSAGES.unavailable);
      }
      const parsed = Recording.safeParse(raw);
      if (!parsed.success) return yield end("failed", "internal", MESSAGES.invalid);

      for (const recorded of parsed.data.events) {
        if (input.signal.aborted) return yield end("cancelled", "aborted", MESSAGES.aborted);
        if (Date.now() >= deadline) return yield end("timed_out", "timeout", MESSAGES.timeout);
        if (this.#speed > 0 && recorded.t > lastT) {
          const wait = Math.min((recorded.t - lastT) / this.#speed, deadline - Date.now());
          await sleep(wait, input.signal);
          if (input.signal.aborted) return yield end("cancelled", "aborted", MESSAGES.aborted);
          if (Date.now() >= deadline) return yield end("timed_out", "timeout", MESSAGES.timeout);
        }
        lastT = recorded.t;
        if (recorded.type === "usage") {
          turns = Math.max(turns, recorded.turn);
          usage = recorded.total;
          costUsd = recorded.costUsd;
        }
        yield structuredClone(recorded);
      }
    } catch {
      yield end("failed", "internal", MESSAGES.failed);
    }
  }
}
