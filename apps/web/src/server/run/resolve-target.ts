import { parsePullRequestUrl, type PullRequestRef, type ReviewRunRequest } from "@prc/shared";
import { getSample, listSamples, type Sample } from "../samples";

export interface RunTarget {
  ref: PullRequestRef;
  /** Canonical `https://github.com/o/r/pull/n`. */
  prUrl: string;
  sampleId?: string;
  /** The built-in sample behind the target (by id or by the same PR), when there is one. */
  sample?: Sample;
}

export type TargetResult = { ok: true; target: RunTarget } | { ok: false; field: string };

export const canonicalPrUrl = (ref: PullRequestRef): string =>
  `https://github.com/${ref.owner}/${ref.repo}/pull/${ref.number}`;

/** Maps a validated request to the PR it names. `field` names the invalid request field. */
export function resolveTarget(request: ReviewRunRequest): TargetResult {
  if (request.sampleId !== undefined) {
    const sample = getSample(request.sampleId);
    if (!sample) return { ok: false, field: "sampleId" };
    return {
      ok: true,
      target: {
        ref: sample.ref,
        prUrl: canonicalPrUrl(sample.ref),
        sampleId: sample.id,
        sample,
      },
    };
  }
  const ref = request.prUrl === undefined ? null : parsePullRequestUrl(request.prUrl);
  if (!ref) return { ok: false, field: "prUrl" };
  const prUrl = canonicalPrUrl(ref);
  // A pasted URL of a built-in sample's PR lets the replay engine find that sample's recording.
  const match = listSamples().find(
    (s) => canonicalPrUrl(s.ref).toLowerCase() === prUrl.toLowerCase(),
  );
  return { ok: true, target: { ref, prUrl, sample: match && getSample(match.id) } };
}
