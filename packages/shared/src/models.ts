import { z } from "zod";

export const ModelId = z.enum(["claude-haiku-5-5", "claude-sonnet-5-5"]);
export type ModelId = z.infer<typeof ModelId>;
export const DEFAULT_MODEL: ModelId = "claude-haiku-5-5";

/** Token counts for one model request, or a running total. */
export const TokenUsage = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative().default(0),
  cacheWriteTokens: z.number().int().nonnegative().default(0),
});
export type TokenUsage = z.infer<typeof TokenUsage>;

/** USD per million tokens. */
export interface PriceTier {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelPrice {
  /** Prompts of at most this many tokens use `base`; longer prompts use `long`. */
  tierThresholdTokens: number;
  base: PriceTier;
  long: PriceTier;
}

const sonnet: PriceTier = { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 };

/** ADR-023. 5-minute cache writes cost 1.25x input; Haiku above 100k prompt tokens uses the long tier. */
export const MODEL_PRICES: Record<ModelId, ModelPrice> = {
  "claude-haiku-5-5": {
    tierThresholdTokens: 100_000,
    base: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    long: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
  "claude-sonnet-5-5": { tierThresholdTokens: Infinity, base: sonnet, long: sonnet },
};

/** Prompt length of one request: uncached input plus cache reads and writes. */
export function promptTokens(u: TokenUsage): number {
  return u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
}

/** Prices each request by its own prompt length; the only cost function in the system. */
export function computeCostUsd(model: ModelId, perRequestUsage: readonly TokenUsage[]): number {
  const price = MODEL_PRICES[model];
  let usd = 0;
  for (const u of perRequestUsage) {
    const t = promptTokens(u) > price.tierThresholdTokens ? price.long : price.base;
    usd +=
      (u.inputTokens * t.input +
        u.outputTokens * t.output +
        u.cacheReadTokens * t.cacheRead +
        u.cacheWriteTokens * t.cacheWrite) /
      1_000_000;
  }
  return usd;
}

/** Share of the prompt served from cache, 0..1 (0 when there is no prompt). */
export function cacheReadShare(usage: TokenUsage): number {
  const total = promptTokens(usage);
  return total === 0 ? 0 : usage.cacheReadTokens / total;
}
