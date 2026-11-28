import type { ReviewEngine } from "@prc/shared";
import { unavailableEngine } from "./unavailable.js";

/** Stub; T19 implements the Agent SDK engine (local, CI and eval runtime). */
export function createAgentSdkEngine(): ReviewEngine {
  return unavailableEngine("agent-sdk", "The agent-sdk engine is not implemented yet.");
}
