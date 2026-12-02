import { Suspense } from "react";
import { connection } from "next/server";
import type { BudgetStatus } from "@prc/shared";
import { Skeleton } from "@/components/dashboard/dashboard";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/db/client";
import { isPublicDemo } from "@/lib/demo/mode";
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
  const demo = isPublicDemo();
  const budget = demo ? null : await loadBudget();
  const samples = listSamples().map(({ id, title }) => ({ id, title }));
  return <PlaygroundClient samples={samples} budget={budget} demo={demo} />;
}

export default function PlaygroundPage() {
  return (
    <PageBody>
      <PageHeader title="Playground" meta="Recorded runs are free and replayed" />
      {/* Static intro: paints with the shell, before the streamed form (keeps mobile LCP early). */}
      <p className="max-w-3xl text-sm text-fg-2">
        Pick a sample pull request or paste a GitHub PR URL, choose a model, and watch the agent
        call its read-only MCP tools before it returns line-level findings and a risk score.
      </p>
      {/* Fallback sizes equal the loaded panels (measured at 390 and 1360 px) so the swap causes no
          layout shift. Mobile stacks the form panel and the empty state; lg shows two columns. */}
      <Suspense
        fallback={
          <div className="grid items-start gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
            <Skeleton label="Loading playground" height="h-[582px] md:h-[481px] lg:h-[498px]" />
            <div
              aria-hidden="true"
              className="h-[103px] rounded-panel border border-line bg-surface lg:h-[84px]"
            />
          </div>
        }
      >
        <Playground />
      </Suspense>
    </PageBody>
  );
}
