import { and, eq } from "drizzle-orm";
import type { RunErrorCode } from "@prc/shared";
import type { Db } from "@/db/client";
import { reviewRuns } from "@/db/schema";

/**
 * Ends a run that never reached the stream (budget refusal, reserve failure). Only a still-running
 * row is touched, with a fixed message, so a later write can never overwrite a real result.
 * Failures are logged without detail: the caller still answers with its own fixed error.
 */
export async function finalizeFailedRun(
  db: Db,
  runId: string,
  code: RunErrorCode,
  message: string,
): Promise<void> {
  try {
    await db
      .update(reviewRuns)
      .set({ status: "failed", errorCode: code, errorMessage: message, finishedAt: new Date() })
      .where(and(eq(reviewRuns.id, runId), eq(reviewRuns.status, "running")));
  } catch {
    console.error("run finalize failed");
  }
}
