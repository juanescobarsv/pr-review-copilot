import { closeDb, exhaustBudget, waitForBudgetSettled } from "./support/db";
import { expect, test } from "./support/fixtures";

test.afterAll(closeDb);

test.describe("budget fixture", { tag: "@budget" }, () => {
  test("sets the counter and restores it afterwards", async ({ budget }) => {
    await budget.set({ spentUsd: 2.5, runs: 12 });
    expect(await budget.get()).toMatchObject({ spentUsd: 2.5, reservedUsd: 0, runs: 12 });
    await budget.set({ reservedUsd: 0.75 });
    expect(await budget.get()).toMatchObject({ spentUsd: 2.5, reservedUsd: 0.75, runs: 12 });
  });

  test("starts every test on a fresh day, whatever the previous test left", async ({ budget }) => {
    expect(await budget.get()).toMatchObject({ spentUsd: 0, reservedUsd: 0, runs: 0 });
    await exhaustBudget("usd");
    expect((await budget.get()).spentUsd).toBe(3);
  });

  test("waitForBudgetSettled resolves when nothing is reserved and fails while it is", async ({
    budget,
  }) => {
    await waitForBudgetSettled();
    await budget.set({ reservedUsd: 0.75 });
    await expect(waitForBudgetSettled(undefined, 300)).rejects.toThrow(/did not settle/);
    await budget.set({ reservedUsd: 0 });
    await waitForBudgetSettled();
  });

  test("resets even after a test that exhausted the budget", async ({ budget }) => {
    expect(await budget.get()).toMatchObject({ spentUsd: 0, runs: 0 });
    await exhaustBudget("runs");
    expect((await budget.get()).runs).toBe(40);
  });
});
