"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { ApiError, type ReviewRunRequestInput } from "@prc/shared";
import { SseFrameError, decodeSse } from "./sse";
import { initialRunState, runReducer, type RunViewState } from "./reducer";
import type { RunErrorKind } from "./errors";

export const RUNS_ENDPOINT = "/api/runs";
const MAX_ERROR_BODY_CHARS = 20_000;

export interface UseRunStream {
  state: RunViewState;
  /** Pass the raw form input, not a parsed request: parsing wraps `byoKey` and would redact it. */
  start: (request: ReviewRunRequestInput) => Promise<void>;
  cancel: () => void;
  reset: () => void;
}

/** Maps a non-2xx response to a typed error; the body is validated, its text never shown. */
async function errorFromResponse(res: Response): Promise<{ kind: RunErrorKind; resetAt?: string }> {
  try {
    const text = await res.text();
    if (text.length <= MAX_ERROR_BODY_CHARS) {
      const r = ApiError.safeParse(JSON.parse(text));
      if (r.success) {
        const at = r.data.resetAt;
        const resetAt = at !== undefined && !Number.isNaN(Date.parse(at)) ? at : undefined;
        return { kind: r.data.code, ...(resetAt ? { resetAt } : {}) };
      }
    }
  } catch {
    // fall through to the status-based mapping
  }
  if (res.status === 400) return { kind: "invalid_request" };
  if (res.status === 429) return { kind: "budget_exceeded" };
  return { kind: "bad_response" };
}

export function useRunStream(endpoint: string = RUNS_ENDPOINT): UseRunStream {
  const [state, dispatch] = useReducer(runReducer, initialRunState);
  const controller = useRef<AbortController | null>(null);

  const abort = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
  }, []);

  // Abort the in-flight request when the component unmounts.
  useEffect(() => abort, [abort]);

  const start = useCallback(
    async (request: ReviewRunRequestInput) => {
      abort();
      const ctl = new AbortController();
      controller.current = ctl;
      const live = () => controller.current === ctl && !ctl.signal.aborted;
      dispatch({ type: "connecting" });
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify(request),
          signal: ctl.signal,
        });
        if (!live()) return;
        if (!res.ok) {
          const e = await errorFromResponse(res);
          if (live()) dispatch({ type: "error", ...e });
          return;
        }
        if (!res.body) {
          dispatch({ type: "error", kind: "bad_response" });
          return;
        }
        let finished = false;
        for await (const msg of decodeSse(res.body)) {
          if (!live()) return;
          if (msg.kind === "error") {
            dispatch({ type: "error", kind: msg.error.code });
            finished = true;
            break;
          }
          dispatch({ type: "event", event: msg.event });
          if (msg.event.type === "run.finished") {
            finished = true;
            break;
          }
        }
        if (!finished && live()) dispatch({ type: "error", kind: "stream_ended" });
      } catch (err) {
        if (!live()) return;
        dispatch({
          type: "error",
          kind: err instanceof SseFrameError ? "invalid_stream" : "network",
        });
      } finally {
        if (controller.current === ctl) controller.current = null;
      }
    },
    [abort, endpoint],
  );

  const cancel = useCallback(() => {
    if (!controller.current) return;
    abort();
    dispatch({ type: "cancelled" });
  }, [abort]);

  const reset = useCallback(() => {
    abort();
    dispatch({ type: "reset" });
  }, [abort]);

  return { state, start, cancel, reset };
}
