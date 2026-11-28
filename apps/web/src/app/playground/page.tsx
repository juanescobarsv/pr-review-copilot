import { Suspense } from "react";
import { connection } from "next/server";
import type { BudgetStatus } from "@prc/shared";
import { Skeleton } from "@/components/dashboard/dashboard";
import { getDb } from "@/db/client";
import { budgetGuardFromEnv } from "@/server/budget";
import { listSamples } from "@/server/samples";
import { PlaygroundClient } from "./playground-client";

export const metadata = { title: "Playground" };

async function loadBudget(): Promise<BudgetStatus | null> {
  try {
    return await budgetGuardFromEnv(getDb()).getBudgetStatus();
  } catch {
    return null;
  }
}

async function Playground() {
  // Budget is per-request data: opt out of build-time prerendering.
  await connection();
  const budget = await loadBudget();
  const samples = listSamples().map(({ id, title }) => ({ id, title }));
  return <PlaygroundClient samples={samples} budget={budget} />;
}

export default function PlaygroundPage() {
  return (
    <main className="mx-auto max-w-4xl space-y-6 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Playground</h1>
      {/* Same height as the loaded budget line and form (444 px below sm, 324 px from sm), so the
          swap causes no layout shift (Lighthouse mobile CLS was 0.08 with h-64). */}
      <Suspense fallback={<Skeleton label="Loading playground" height="h-[444px] sm:h-[324px]" />}>
        <Playground />
      </Suspense>
    </main>
  );
}
