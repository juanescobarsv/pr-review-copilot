"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ModelId, ReviewResult, type BudgetStatus, type ReviewRunRequestInput } from "@prc/shared";
import { REPLAY_LABEL } from "@/lib/run-labels";
import { useRunStream, type RunViewState } from "@/lib/run-stream";
import { RunTracePanel, formatCost } from "@/components/run";
import { ReviewResultView } from "@/components/review";
import { Panel } from "@/components/ui/panel";
import { EmptyState, buttonClass } from "@/components/ui/states";
import { PostReviewPanel } from "@/components/posting/post-review-panel";
import { buildRequest, type PlaygroundForm } from "./form-logic";

export interface PlaygroundClientProps {
  samples: readonly { id: string; title: string }[];
  budget: BudgetStatus | null;
  /** Public demo: replay only, so live controls, budget and posting are hidden. */
  demo?: boolean;
}

const MODEL_LABEL: Record<ModelId, string> = {
  "claude-haiku-5-5": "Haiku (default, cheaper)",
  "claude-sonnet-5-5": "Sonnet (slower, deeper)",
};

const field =
  "h-11 w-full rounded-control border border-line-strong bg-bg px-2 text-sm text-fg md:h-8";
const label = "text-xs text-fg-2";
const radio = "flex min-h-11 items-center gap-2 text-sm text-fg md:min-h-8";

function BudgetLine({ budget }: { budget: BudgetStatus | null }) {
  if (!budget) return <p className="text-xs text-fg-2">The budget status is unavailable.</p>;
  return (
    <p className="font-mono text-2xs tabular-nums text-fg-2" data-testid="budget-status">
      Today&apos;s budget: {formatCost(budget.remainingUsd)} left of{" "}
      {formatCost(budget.dailyBudgetUsd)} ({budget.runs} of {budget.runLimit} runs used).
    </p>
  );
}

/** Selection state lives here, one level above the markdown bodies, and resets per run. */
function FinishedRun({
  state,
  result,
  demo,
}: {
  state: RunViewState;
  result: ReviewResult;
  demo: boolean;
}) {
  const [selected, setSelected] = useState<ReadonlySet<number>>(
    () => new Set(result.comments.map((_, i) => i)),
  );
  const recorded = state.source === "recorded";
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {(recorded || (state.runId !== null && !demo)) && (
        <div className="flex flex-wrap items-center gap-3">
          {recorded && (
            <p
              data-testid="recorded-label"
              className="inline-block rounded-tag border border-line-strong px-1.5 py-px text-2xs text-fg-2"
            >
              {REPLAY_LABEL}
            </p>
          )}
          {state.runId !== null && !demo && (
            <a
              className="inline-flex min-h-11 items-center text-sm text-accent underline md:min-h-0"
              href={`/runs/${state.runId}`}
              data-testid="run-link"
            >
              Open run details
            </a>
          )}
        </div>
      )}
      <ReviewResultView
        result={result}
        partial={state.partial}
        skippedFiles={state.skippedFiles}
        selection={{ selected, onChange: setSelected }}
      />
      {!demo && state.runId !== null && state.pr !== null && (
        <PostReviewPanel
          runId={state.runId}
          commentCount={result.comments.length}
          selected={selected}
          onSelectionChange={setSelected}
          disabledReason={null}
          prUrl={`https://github.com/${state.pr.owner}/${state.pr.repo}/pull/${state.pr.number}`}
        />
      )}
    </div>
  );
}

export function PlaygroundClient({ samples, budget, demo = false }: PlaygroundClientProps) {
  const router = useRouter();
  const { state, start, cancel, reset } = useRunStream();
  const [form, setForm] = useState<PlaygroundForm>({
    source: samples.length > 0 ? "sample" : "url",
    prUrl: "",
    sampleId: samples[0]?.id ?? "",
    model: "claude-haiku-5-5",
    keySource: "server",
    byoKey: "",
    mode: "recorded",
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [lastRequest, setLastRequest] = useState<ReviewRunRequestInput | null>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof PlaygroundForm>(key: K, value: PlaygroundForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const busy = state.phase === "connecting" || state.phase === "streaming";
  const recorded = form.source === "sample" && form.mode === "recorded";
  const usesByo = form.keySource === "byo" && !recorded;

  // The server-side budget line is stale once a run settles; re-render it from the server.
  useEffect(() => {
    if (state.phase === "done" || state.phase === "error") router.refresh();
  }, [state.phase, router]);

  // The key, and the request that carried it, are not needed once a run settles (success or
  // error): drop them so they do not linger in component state. A retry of a keyless request
  // stays possible; a BYO run asks for the key again.
  // (Adjusted during render on the phase change, the React-endorsed alternative to an effect.)
  const [seenPhase, setSeenPhase] = useState(state.phase);
  if (seenPhase !== state.phase) {
    setSeenPhase(state.phase);
    if (state.phase === "done" || state.phase === "error") {
      if (form.byoKey !== "") setForm({ ...form, byoKey: "" });
      if (lastRequest?.byoKey !== undefined) setLastRequest(null);
    }
  }

  const parsedResult = useMemo(() => {
    if (state.phase !== "done" || state.result === null) return null;
    const r = ReviewResult.safeParse(state.result);
    return r.success ? r.data : null;
  }, [state.phase, state.result]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = buildRequest(form);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors([]);
    setLastRequest(built.input);
    void start(built.input);
  }

  function useOwnKey() {
    setForm((f) => ({ ...f, keySource: "byo", mode: "live" }));
    reset();
    setTimeout(() => keyRef.current?.focus(), 0);
  }

  const idle = state.phase === "idle";
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
      <Panel title="Configuration">
        <form
          onSubmit={submit}
          noValidate
          className="flex flex-col gap-4"
          aria-label="Review request"
        >
          {demo ? (
            <p className="text-xs text-fg-2" data-testid="demo-replay-note">
              Public demo: only the synthetic sample replays here (a hand-written review). No live
              review runs.
            </p>
          ) : (
            <BudgetLine budget={budget} />
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className={`${label} mb-1`}>Pull request</legend>
            <div className="flex flex-wrap gap-x-4">
              <label className={radio}>
                <input
                  type="radio"
                  name="source"
                  className="accent-accent"
                  checked={form.source === "sample"}
                  onChange={() => set("source", "sample")}
                  disabled={samples.length === 0}
                />
                Sample
              </label>
              <label className={radio}>
                <input
                  type="radio"
                  name="source"
                  className="accent-accent"
                  checked={form.source === "url"}
                  onChange={() => set("source", "url")}
                />
                PR URL
              </label>
            </div>
            {form.source === "sample" ? (
              <select
                aria-label="Sample"
                className={field}
                value={form.sampleId}
                onChange={(e) => set("sampleId", e.target.value)}
              >
                {samples.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="url"
                aria-label="Pull request URL"
                placeholder="https://github.com/owner/repo/pull/1"
                className={`${field} font-mono`}
                value={form.prUrl}
                onChange={(e) => set("prUrl", e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </fieldset>

          {!demo && (
            <>
              <label className="flex flex-col gap-1">
                <span className={label}>Model</span>
                <select
                  aria-label="Model"
                  className={field}
                  value={form.model}
                  onChange={(e) => set("model", ModelId.parse(e.target.value))}
                >
                  {ModelId.options.map((m) => (
                    <option key={m} value={m}>
                      {MODEL_LABEL[m]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className={label}>Mode</span>
                <select
                  aria-label="Mode"
                  className={field}
                  value={form.source === "url" ? "live" : form.mode}
                  disabled={form.source === "url"}
                  onChange={(e) => set("mode", e.target.value === "live" ? "live" : "recorded")}
                >
                  <option value="recorded">Replay (free, synthetic sample)</option>
                  <option value="live">Live (calls the model)</option>
                </select>
              </label>

              <fieldset className="flex flex-col gap-1 disabled:opacity-60" disabled={recorded}>
                <legend className={`${label} mb-1`}>API key</legend>
                <label className={radio}>
                  <input
                    type="radio"
                    name="keySource"
                    className="accent-accent"
                    checked={!usesByo}
                    onChange={() => set("keySource", "server")}
                  />
                  Server key (counts against the daily budget)
                </label>
                <label className={radio}>
                  <input
                    type="radio"
                    name="keySource"
                    className="accent-accent"
                    checked={usesByo}
                    onChange={() => set("keySource", "byo")}
                  />
                  Bring my own key
                </label>
                {usesByo && (
                  <div className="flex flex-col gap-1">
                    <input
                      ref={keyRef}
                      type="password"
                      aria-label="Anthropic API key"
                      className={`${field} font-mono`}
                      value={form.byoKey}
                      onChange={(e) => set("byoKey", e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <p className="text-xs text-fg-2">
                      Sent once with this request. It is never stored in the browser or on the
                      server.
                    </p>
                  </div>
                )}
              </fieldset>
            </>
          )}

          {errors.length > 0 && (
            <ul
              role="alert"
              aria-label="Form errors"
              className="list-disc pl-5 text-sm text-critical-fg"
            >
              {errors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}

          <button type="submit" disabled={busy} className={`${buttonClass("primary")} w-full`}>
            Run review
          </button>
        </form>
      </Panel>

      <div className="flex min-w-0 flex-col gap-4">
        {idle && (
          <EmptyState title="No run yet" testId="playground-empty">
            {demo
              ? "Replay the sample's hand-written review. The trace and findings appear here."
              : "Pick a sample and run a review. The trace, findings and posting controls appear here."}
          </EmptyState>
        )}
        <RunTracePanel
          state={state}
          onCancel={cancel}
          onRetry={state.error && lastRequest ? () => void start(lastRequest) : undefined}
        />
        {state.error?.kind === "budget_exceeded" && (
          <button
            type="button"
            onClick={useOwnKey}
            className={`${buttonClass("secondary")} self-start`}
          >
            Use my own key
          </button>
        )}
        {parsedResult && (
          <FinishedRun key={state.runId ?? "run"} state={state} result={parsedResult} demo={demo} />
        )}
      </div>
    </div>
  );
}
