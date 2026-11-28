import type { RunEvent } from "@prc/shared";
import { getSample } from "@/server/samples";

export const COUPON_SHA = "a".repeat(40);

/** Pipeline-level prefix plus the engine events of the coupon recording. */
export function couponEvents(runId = "11111111-1111-4111-8111-111111111111"): RunEvent[] {
  const sample = getSample("coupon-redemption");
  if (!sample) throw new Error("coupon sample missing");
  return [
    {
      type: "run.started",
      t: 0,
      runId,
      pr: sample.ref,
      model: "claude-haiku-5-5",
      engine: "replay",
      source: "recorded",
    },
    {
      type: "pr.loaded",
      t: 1,
      title: sample.title,
      headSha: COUPON_SHA,
      baseSha: "b".repeat(40),
      fileCount: 3,
      additions: 10,
      deletions: 2,
      partial: true,
      skippedFiles: ["big.lock"],
    },
    ...sample.recording.events,
  ];
}

export async function* from<T>(items: readonly T[]): AsyncGenerator<T> {
  for (const i of items) yield i;
}

export async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}
