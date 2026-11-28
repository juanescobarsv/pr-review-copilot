import { Suspense } from "react";

// Stub: T26 owns this page. `params` is runtime data under cacheComponents, hence the Suspense.
async function RunId({ params }: { params: PageProps<"/runs/[id]">["params"] }) {
  const { id } = await params;
  return <p className="mt-2 font-mono text-sm">Run {id}</p>;
}

export default function RunPage(props: PageProps<"/runs/[id]">) {
  return (
    <main className="mx-auto max-w-3xl p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Run</h1>
      <Suspense fallback={<p className="mt-2 text-sm">Loading</p>}>
        <RunId params={props.params} />
      </Suspense>
    </main>
  );
}
