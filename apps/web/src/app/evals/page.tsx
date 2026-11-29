import { Suspense } from "react";
import { connection } from "next/server";
import { EvalsTable } from "@/components/evals/evals-table";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { getDb } from "@/db/client";
import { getEvalSummaries } from "@/server/queries/evals";

export const metadata = { title: "Evals" };

async function Results() {
  await connection();
  let summaries;
  try {
    summaries = await getEvalSummaries(getDb());
  } catch {
    return (
      <ErrorState title="Eval results unavailable">
        The eval results could not be loaded. Try again in a moment.
      </ErrorState>
    );
  }
  return <EvalsTable summaries={summaries} />;
}

export default function EvalsPage() {
  return (
    <PageBody>
      <PageHeader
        title="Evals"
        meta={
          <>
            Precision, recall, F1 and critical recall against a labelled dataset, with cost and
            latency per model. Method, targets and known limits are in{" "}
            <code className="font-mono">docs/evals.md</code>.
          </>
        }
      />
      <Suspense fallback={<Skeleton label="Loading eval results" className="h-72" />}>
        <Results />
      </Suspense>
    </PageBody>
  );
}
