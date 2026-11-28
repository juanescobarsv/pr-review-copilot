import { Buffer } from "node:buffer";
import { GitHubError } from "@prc/shared";
import { MAX_RESULT_BYTES } from "../untrusted.js";
import type { ToolContext } from "./define.js";

/** True when the per-run GitHub request budget ran out: tools degrade to a truncated result. */
export function isBudgetError(err: unknown): boolean {
  return err instanceof GitHubError && err.code === "request_budget_exceeded";
}

/** Paths a context tool may be asked about: the head tree's files plus the PR's live files. */
export async function knownPaths(ctx: ToolContext): Promise<Set<string>> {
  const [files, tree] = await Promise.all([ctx.files(), ctx.tree()]);
  const out = new Set<string>();
  for (const e of tree.entries) if (e.type === "blob") out.add(e.path);
  for (const f of files) if (f.status !== "removed") out.add(f.filename);
  return out;
}

/**
 * Encodes `build(n)` as JSON, halving `n` until the text fits the result budget, so JSON is never
 * cut mid-string. Returns the text, the final `n` and whether it had to shrink.
 */
export function fitJson(
  build: (n: number) => unknown,
  start: number,
): { json: string; n: number; shrunk: boolean } {
  let n = start;
  let json = JSON.stringify(build(n), null, 1);
  while (Buffer.byteLength(json) > MAX_RESULT_BYTES - 1000 && n > 0) {
    n = Math.floor(n / 2);
    json = JSON.stringify(build(n), null, 1);
  }
  return { json, n, shrunk: n < start };
}
