import { desc } from "drizzle-orm";
import { EvalRunSummary } from "@prc/shared";
import type { Db } from "@/db/client";
import { evalRuns } from "@/db/schema";

export const EVALS_READ_FAILED_MESSAGE = "The eval results could not be loaded.";

/**
 * Newest eval summary per (dataset version, model), as loaded by the seed or by `evals:publish`.
 * Rows whose stored summary no longer parses are skipped. Throws a fixed-message error on a DB
 * failure (driver errors carry SQL and values and must not reach the page).
 */
export async function getEvalSummaries(db: Db): Promise<EvalRunSummary[]> {
  let rows: { summary: unknown }[];
  try {
    rows = await db
      .select({ summary: evalRuns.summary })
      .from(evalRuns)
      .orderBy(desc(evalRuns.createdAt));
  } catch {
    throw new Error(EVALS_READ_FAILED_MESSAGE);
  }
  const seen = new Set<string>();
  const out: EvalRunSummary[] = [];
  for (const row of rows) {
    const parsed = EvalRunSummary.safeParse(row.summary);
    if (!parsed.success) continue;
    const key = JSON.stringify([parsed.data.datasetVersion, parsed.data.model]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed.data);
  }
  return out.sort(
    (a, b) => b.datasetVersion.localeCompare(a.datasetVersion) || a.model.localeCompare(b.model),
  );
}
