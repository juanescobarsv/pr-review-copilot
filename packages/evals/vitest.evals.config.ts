import { defineConfig } from "vitest/config";

/**
 * Eval suite (`*.eval.ts`), run by `pnpm evals`; never part of `pnpm test`. A sequential full run
 * on the `claude-cli` engine takes about 15 minutes, so `EVAL_TIMEOUT_MS` can raise the default
 * 5-minute limit (bounded at 2 hours).
 */
const requested = Number(process.env.EVAL_TIMEOUT_MS);
const testTimeout =
  Number.isInteger(requested) && requested > 0 ? Math.min(requested, 7_200_000) : 300_000;

export default defineConfig({
  test: { include: ["src/**/*.eval.ts"], testTimeout },
});
