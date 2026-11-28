import { z } from "zod";
import { PrFixture, treeSha } from "@prc/mcp-server/github";
import { Recording } from "@prc/agent/recording";
import { CaseId, type PullRequestRef } from "@prc/shared";
import samplesJson from "./samples.json";
import couponRecording from "./recordings/coupon-redemption.json";

/** Statically imported JSON only: no `fs` at runtime (ADR-021). T27 replaces the recording files. */
const RECORDINGS: ReadonlyMap<string, unknown> = new Map([["coupon-redemption", couponRecording]]);

const SamplesFile = z.object({
  version: z.literal(1),
  samples: z.array(z.object({ id: CaseId, fixture: PrFixture })),
});

export interface Sample {
  id: string;
  title: string;
  ref: PullRequestRef;
  fixture: PrFixture;
  recording: Recording;
  headSha: string;
  baseSha: string;
}

export type SampleSummary = Pick<Sample, "id" | "title" | "ref"> & {
  capturedFrom: Recording["meta"]["capturedFrom"];
  model: Recording["meta"]["model"];
};

let cache: ReadonlyMap<string, Sample> | undefined;

/** Parses and cross-checks the compiled JSON once; a `Map` keeps ids such as `constructor` safe. */
function load(): ReadonlyMap<string, Sample> {
  if (cache) return cache;
  const file = SamplesFile.parse(samplesJson);
  const out = new Map<string, Sample>();
  for (const { id, fixture } of file.samples) {
    const raw = RECORDINGS.get(id);
    if (raw === undefined) throw new Error(`Sample "${id}" has no recording`);
    const recording = Recording.parse(raw);
    if (recording.meta.sampleId !== id) {
      throw new Error(`Recording for "${id}" names another sample`);
    }
    out.set(id, {
      id,
      title: fixture.title,
      ref: fixture.ref,
      fixture,
      recording,
      headSha: treeSha("head", fixture.head),
      baseSha: treeSha("base", fixture.base),
    });
  }
  cache = out;
  return out;
}

export function listSamples(): SampleSummary[] {
  return [...load().values()].map((s) => ({
    id: s.id,
    title: s.title,
    ref: { ...s.ref },
    capturedFrom: s.recording.meta.capturedFrom,
    model: s.recording.meta.model,
  }));
}

/** Returns a copy, so callers can never mutate the cached sample. */
export function getSample(id: string): Sample | undefined {
  const sample = load().get(id);
  return sample === undefined ? undefined : structuredClone(sample);
}
