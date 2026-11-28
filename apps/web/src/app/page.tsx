import { Suspense } from "react";
import { ModelId, type BudgetStatus, type RunSummary } from "@prc/shared";
import {
  BudgetTile,
  Comparison,
  RunsSection,
  SectionError,
  Skeleton,
} from "@/components/dashboard/dashboard";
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

async function Stats() {
  const loaded = await loadRuns();
  if (!loaded) return <SectionError what="The statistics" />;
  if (loaded.runs.length === 0) return null;
  return <Comparison runs={loaded.runs} now={loaded.now} />;
}

async function Runs({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const raw = (await searchParams).model;
  const parsed = ModelId.safeParse(Array.isArray(raw) ? raw[0] : raw);
  const loaded = await loadRuns();
  if (!loaded) return <SectionError what="The runs" />;
  if (loaded.runs.length === 0) {
    return (
      <p className="rounded border border-dashed border-neutral-400 p-6 text-sm">
        No runs yet. Review a pull request in the playground and it will show up here.
      </p>
    );
  }
  return (
    <RunsSection runs={loaded.runs} filter={parsed.success ? parsed.data : null} now={loaded.now} />
  );
}

export default function Home(props: PageProps<"/">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-6 py-8">
      <header>
        <h1 className="text-4xl font-semibold tracking-tight">PR Review Copilot</h1>
        <p className="mt-2 text-lg text-neutral-600 dark:text-neutral-400">
          A Claude Agent SDK reviewer that reads pull requests through a custom MCP server and posts
          structured, line-level findings with a risk score.
        </p>
      </header>
      <Suspense fallback={<Skeleton label="Loading budget" height="h-28" />}>
        <Budget />
      </Suspense>
      <Suspense fallback={<Skeleton label="Loading statistics" height="h-64" />}>
        <Stats />
      </Suspense>
      <Suspense fallback={<Skeleton label="Loading runs" height="h-64" />}>
        <Runs searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}
