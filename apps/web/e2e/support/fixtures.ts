import { test as base } from "@playwright/test";
import { getBudget, lockBudget, resetBudget, setBudget, todayUtc, type BudgetRow } from "./db";

export interface BudgetControl {
  get(): Promise<BudgetRow>;
  set(values: Parameters<typeof setBudget>[0]): Promise<BudgetRow>;
}

/**
 * RULE: every test that reserves, spends or sets budget (a server-key live run, `exhaustBudget`,
 * `setBudget`) takes the `budget` fixture and is tagged `@budget`, so it runs in the `serial`
 * project after the main one. Tests in the main project never touch `daily_budget`.
 *
 * A `@budget` test that starts a server-key run must wait for it to finish AND call
 * `waitForBudgetSettled()` (from `./db`) before it ends: the run reconciles its reservation in
 * `after()`, which can lag the terminal event, and teardown would otherwise race it.
 *
 * The fixture holds a cross-worker lock, starts the test on a fresh day (counter reset) and puts
 * the previous counter back afterwards.
 */
export const test = base.extend<{ budget: BudgetControl }>({
  // Playwright needs the destructuring pattern even when no fixture is used; `provide` is its `use`
  // callback (renamed: the react-hooks lint rule mistakes `use` for a hook).
  budget: async ({}, provide) => {
    const release = await lockBudget();
    const day = todayUtc();
    const before = await getBudget(day);
    await resetBudget(day);
    try {
      await provide({ get: () => getBudget(day), set: (values) => setBudget(values, day) });
    } finally {
      await resetBudget(day);
      if (before.spentUsd > 0 || before.reservedUsd > 0 || before.runs > 0) {
        await setBudget(before, day);
      }
      await release();
    }
  },
});

export { expect } from "@playwright/test";
