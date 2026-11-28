import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { SectionError, Skeleton } from "@/components/dashboard/dashboard";
import { RunDetailView } from "@/components/run-detail/run-detail";
import { disabledReasonFor } from "@/components/posting/disabled-reason";
import { getDb } from "@/db/client";
import { reviewRuns } from "@/db/schema";
import { serverEnv } from "@/lib/env";
import { getRunDetail } from "@/server/run/store";

export const metadata: Metadata = { title: "Run" };

// `params` is runtime data under cacheComponents, hence the Suspense around the async part.
async function Detail({ params }: { params: PageProps<"/runs/[id]">["params"] }) {
  const { id } = await params;
  let run;
  let disabledReason: string | null = null;
  try {
    const db = getDb();
    run = await getRunDetail(id, db);
    if (run !== null) {
      const [row] = await db
        .select({ repoPrivate: reviewRuns.repoPrivate })
        .from(reviewRuns)
        .where(eq(reviewRuns.id, run.id))
        .limit(1);
      disabledReason = disabledReasonFor(run, row?.repoPrivate ?? null, serverEnv());
    }
  } catch {
    return <SectionError what="The run" />;
  }
  if (run === null) notFound();
  return <RunDetailView run={run} disabledReason={disabledReason} />;
}

export default function RunPage(props: PageProps<"/runs/[id]">) {
  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-8">
      <Suspense fallback={<Skeleton label="Loading run" height="h-64" />}>
        <Detail params={props.params} />
      </Suspense>
    </main>
  );
}
