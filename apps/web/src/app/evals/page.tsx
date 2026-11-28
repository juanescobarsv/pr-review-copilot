import { Suspense } from "react";
import { connection } from "next/server";
import { SectionError, Skeleton } from "@/components/dashboard/dashboard";
import { EvalsTable } from "@/components/evals/evals-table";
import { getDb } from "@/db/client";
import { getEvalSummaries } from "@/server/queries/evals";

export const metadata = { title: "Evals" };

async function Results() {
  await connection();
  let summaries;
  try {
    summaries = await getEvalSummaries(getDb());
  } catch {
    return <SectionError what="The eval results" />;
  }
  return <EvalsTable summaries={summaries} />;
}

export default function EvalsPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Evals</h1>
        <p className="mt-2 text-neutral-600 dark:text-neutral-400">
          Precision, recall, F1 and critical recall against a labelled dataset, with cost and
          latency per model. Method, targets and known limits are in{" "}
          <code className="font-mono">docs/evals.md</code>.
        </p>
      </header>
      <Suspense fallback={<Skeleton label="Loading eval results" height="h-48" />}>
        <Results />
      </Suspense>
    </main>
  );
}
