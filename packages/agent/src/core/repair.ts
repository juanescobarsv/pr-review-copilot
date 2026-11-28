import type { DiffIndex, ReviewResult, RunStatus } from "@prc/shared";
import {
  MAX_ISSUE_CHARS,
  MAX_REPAIR_ISSUES,
  mapLimitToStatus,
  truncate,
  type LimitKind,
} from "./limits.js";
import { validateReview, type ValidateOptions, type ValidationStats } from "./validate.js";

/**
 * The single repair turn. Pass validator issues ONLY (schema paths and fixed messages), never
 * model, tool or upstream text; they are still bounded.
 */
export function buildRepairPrompt(issues: readonly string[]): string {
  const list = issues
    .slice(0, MAX_REPAIR_ISSUES)
    .map((i) => `- ${truncate(i.replace(/\s+/g, " "), MAX_ISSUE_CHARS)}`)
    .join("\n");
  return `Your previous answer was not valid. Problems:\n${list}\n\nReply again with a single corrected JSON object ({"summary","riskScore","comments"}) and nothing else. Do not call more tools unless you must.`;
}

/**
 * Engines throw this from the repair callback when the repair turn hit a run limit or was
 * aborted, so the run ends as `capped`, `timed_out` or `cancelled` instead of `failed`.
 * It carries no message: nothing from upstream is ever surfaced.
 */
export class RepairLimitError extends Error {
  constructor(readonly limit: LimitKind) {
    super("repair interrupted");
    this.name = "RepairLimitError";
  }
}

export type FinalizeOutcome =
  | { ok: true; result: ReviewResult; stats: ValidationStats; repaired: boolean }
  | {
      ok: false;
      code: "invalid_output";
      status: "invalid_output";
      issues: string[];
      repaired: boolean;
    }
  | {
      ok: false;
      code: LimitKind | "model_error";
      status: RunStatus;
      issues: string[];
      repaired: true;
    };

function classifyRepairFailure(e: unknown): { status: RunStatus; code: LimitKind | "model_error" } {
  if (e instanceof RepairLimitError) return mapLimitToStatus(e.limit);
  if (e instanceof Error && e.name === "AbortError") return mapLimitToStatus("aborted");
  return { status: "failed", code: "model_error" };
}

/**
 * Engine-agnostic validate-then-repair flow: validates `raw`; on failure calls
 * `requestRepair` exactly once with the repair prompt and validates again. A rejected repair
 * request is classified (limit, abort, timeout or `model_error`) with a fixed message; the
 * caller's error text is never surfaced.
 */
export async function finalizeReview(
  raw: unknown,
  diffIndex: DiffIndex,
  requestRepair: (prompt: string) => Promise<unknown>,
  options: ValidateOptions,
): Promise<FinalizeOutcome> {
  const first = validateReview(raw, diffIndex, options);
  if (first.ok) return { ...first, repaired: false };
  let repairedRaw: unknown;
  try {
    repairedRaw = await requestRepair(buildRepairPrompt(first.issues));
  } catch (e) {
    const { status, code } = classifyRepairFailure(e);
    return {
      ok: false,
      code,
      status,
      issues: ["The repair request did not complete."],
      repaired: true,
    };
  }
  const second = validateReview(repairedRaw, diffIndex, options);
  if (second.ok) return { ...second, repaired: true };
  return {
    ok: false,
    code: "invalid_output",
    status: "invalid_output",
    issues: second.issues,
    repaired: true,
  };
}
