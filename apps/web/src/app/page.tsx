import { Suspense } from "react";
import { ModelId, type BudgetStatus, type RunSummary } from "@prc/shared";
import {
  BudgetTile,
  Comparison,
  LatencyCostPanel,
  NoRuns,
  RunsSection,
  SectionError,
  Skeleton,
} from "@/components/dashboard/dashboard";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/db/client";
import { budgetGuardFromEnv } from "@/server/budget";
import { listRuns } from "@/server/run/store";

/** Newest runs the dashboard reads; statistics and the table share this window. */
const WINDOW = 100;

async function loadRuns(): Promise<{ runs: RunSummary[]; now: number } | null> {
  try {
    const runs = await listRuns({ limit: WINDOW }, getDb());
    return { runs, now: Date.now() };
  } catch {
    return null;
  }
}

async function loadBudget(): Promise<BudgetStatus | null> {
  try {
    return await budgetGuardFromEnv(getDb()).getBudgetStatus();
  } catch {
    return null;
  }
}

async function Budget() {
  const budget = await loadBudget();
  return budget ? <BudgetTile budget={budget} /> : <SectionError what="The budget status" />;
}

async function Charts() {
  const loaded = await loadRuns();
  if (!loaded) return <SectionError what="The statistics" />;
  if (loaded.runs.length === 0) return null;
  return <LatencyCostPanel runs={loaded.runs} now={loaded.now} />;
}

async function Stats() {
  const loaded = await loadRuns();
  if (!loaded || loaded.runs.length === 0) return null;
  return <Comparison runs={loaded.runs} now={loaded.now} />;
}

async function Runs({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const raw = (await searchParams).model;
  const parsed = ModelId.safeParse(Array.isArray(raw) ? raw[0] : raw);
  const loaded = await loadRuns();
  if (!loaded) return <SectionError what="The runs" />;
  if (loaded.runs.length === 0) return <NoRuns />;
  return (
    <RunsSection runs={loaded.runs} filter={parsed.success ? parsed.data : null} now={loaded.now} />
  );
}

export default function Home(props: PageProps<"/">) {
  return (
    <PageBody>
      <PageHeader title="Dashboard" meta={`UTC · newest ${WINDOW} runs`} />
      <p className="max-w-3xl text-xs text-fg-2">
        PR Review Copilot: a Claude Agent SDK reviewer that reads pull requests through a custom MCP
        server and posts structured, line-level findings with a risk score.
      </p>
      <div className="grid gap-4 lg:grid-cols-5">
        <Suspense fallback={<Skeleton label="Loading budget" height="h-[216px] lg:col-span-2" />}>
          <Budget />
        </Suspense>
        <Suspense
          fallback={
            <Skeleton
              label="Loading charts"
              height="h-[308px] sm:h-[175px] lg:col-span-3 lg:h-[216px]"
            />
          }
        >
          <Charts />
        </Suspense>
      </div>
      <Suspense
        fallback={
          <Skeleton label="Loading statistics" height="h-[374px] md:h-[356px] lg:h-[273px]" />
        }
      >
        <Stats />
      </Suspense>
      <Suspense
        fallback={<Skeleton label="Loading runs" height="h-[724px] md:h-[685px] xl:h-[498px]" />}
      >
        <Runs searchParams={props.searchParams} />
      </Suspense>
    </PageBody>
  );
}
