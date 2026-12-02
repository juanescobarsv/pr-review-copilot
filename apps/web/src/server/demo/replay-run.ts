import { createEngine } from "@prc/agent";
import { Secret, type ApiError, type ReviewRunRequest } from "@prc/shared";
import { getGitHubReadPort } from "../github/factory";
import { decouple } from "../run/buffer";
import { resolveTarget } from "../run/resolve-target";
import { pipeline, withZeroCost, MAX_BUFFERED_EVENTS } from "../run/run-review";
import { toSseStream } from "../run/sse";

export const DEMO_REPLAY_ONLY_MESSAGE =
  "This public demo replays recorded examples only. Choose one of the sample pull requests; no live review runs here.";

export type DemoRunResult =
  | { ok: true; runId: string; stream: ReadableStream<Uint8Array> }
  | { ok: false; status: number; error: ApiError };

/**
 * Public demo run: only a sample (by id, or by its exact PR URL) is served, from its recording and
 * fixture. No database, budget, GitHub, model or CLI is touched, and the run is not stored, so the
 * stream is the only place it exists.
 */
export function startDemoRun(request: ReviewRunRequest, clientSignal?: AbortSignal): DemoRunResult {
  const resolved = resolveTarget(request);
  const sample = resolved.ok ? resolved.target.sample : undefined;
  if (!resolved.ok || !sample) {
    return {
      ok: false,
      status: 422,
      error: { code: "no_recording", message: DEMO_REPLAY_ONLY_MESSAGE },
    };
  }
  const { target } = resolved;
  const runId = crypto.randomUUID();
  const controller = new AbortController();
  clientSignal?.addEventListener("abort", () => controller.abort(), { once: true });

  const events = withZeroCost(
    pipeline({
      runId,
      target: { ...target, sampleId: sample.id },
      model: sample.recording.meta.model,
      engine: createEngine("replay", { sampleId: sample.id, recording: () => sample.recording }),
      engineKind: "replay",
      source: "recorded",
      apiKey: new Secret("recorded"),
      // The env is explicit so nothing reads server secrets: a sample id always selects the fixture.
      port: getGitHubReadPort(
        { ref: target.ref, sampleId: sample.id },
        { env: { GITHUB_ADAPTER: "fixture", GITHUB_TOKEN: undefined, GITHUB_POST_ALLOWLIST: [] } },
      ),
      capUsd: 0,
      enforceCap: false,
      controller,
      now: Date.now,
    }),
  );
  const { iterable } = decouple(events, {
    maxBuffered: MAX_BUFFERED_EVENTS,
    onReturn: () => controller.abort(),
  });
  return {
    ok: true,
    runId,
    stream: toSseStream(iterable, { onCancel: () => controller.abort() }),
  };
}
