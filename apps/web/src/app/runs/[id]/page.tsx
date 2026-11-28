import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SectionError, Skeleton } from "@/components/dashboard/dashboard";
import { RunDetailView } from "@/components/run-detail/run-detail";
import { getDb } from "@/db/client";
import { getRunDetail } from "@/server/run/store";

export const metadata: Metadata = { title: "Run" };

// `params` is runtime data under cacheComponents, hence the Suspense around the async part.
async function Detail({ params }: { params: PageProps<"/runs/[id]">["params"] }) {
  const { id } = await params;
  let run;
  try {
    run = await getRunDetail(id, getDb());
  } catch {
    return <SectionError what="The run" />;
  }
  if (run === null) notFound();
  return <RunDetailView run={run} />;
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
