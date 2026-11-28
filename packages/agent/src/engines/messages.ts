import type { ReviewEngine } from "@prc/shared";
import { unavailableEngine } from "./unavailable.js";

/** Stub; T20 implements the Messages API tool loop (production runtime). */
export function createMessagesEngine(): ReviewEngine {
  return unavailableEngine("messages", "The messages engine is not implemented yet.");
}
