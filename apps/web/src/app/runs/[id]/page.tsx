import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { SectionError, Skeleton } from "@/components/dashboard/dashboard";
import { PageBody } from "@/components/ui/page-header";
import { RunDetailView } from "@/components/run-detail/run-detail";
import { disabledReasonFor } from "@/components/posting/disabled-reason";
import { getDb } from "@/db/client";
import { isPublicDemo } from "@/lib/demo/mode";
import { reviewRuns } from "@/db/schema";
import { serverEnv } from "@/lib/env";
import { getRunDetail } from "@/server/run/store";

export const metadata: Metadata = { title: "Run" };

const DEMO_POST_DISABLED = "Posting to GitHub is disabled in the public demo (read-only).";

// `params` is runtime data under cacheComponents, hence the Suspense around the async part.
async function Detail({ params }: { params: PageProps<"/runs/[id]">["params"] }) {
  const { id } = await params;
  let run;
  let disabledReason: string | null = null;
  try {
    const db = getDb();
    run = await getRunDetail(id, db);
    if (run !== null && isPublicDemo()) {
      disabledReason = DEMO_POST_DISABLED;
    } else if (run !== null) {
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
    <PageBody>
      {/* Static intro: paints with the shell, before the streamed run data (keeps mobile LCP early). */}
      <p className="max-w-3xl text-sm text-fg-2">
        One stored review run: usage and cost, the agent&apos;s tool calls on a time axis, the
        findings with their risk score, and the panel that posts selected comments to GitHub.
      </p>
      <Suspense
        fallback={
          <Skeleton
            label="Loading run"
            height="h-[2088px] md:h-[1825px] lg:h-[1455px] xl:h-[1344px]"
          />
        }
      >
        <Detail params={props.params} />
      </Suspense>
    </PageBody>
  );
}
