import { defineConfig } from "vitest/config";

/** Eval suite (`*.eval.ts`), run by `pnpm evals` once T15 lands; never part of `pnpm test`. */
export default defineConfig({
  test: { include: ["src/**/*.eval.ts"], testTimeout: 300_000 },
});
