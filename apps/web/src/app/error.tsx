"use client";

// Fixed copy only: the thrown value may carry upstream or database text, so it is never rendered.
export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto flex max-w-3xl flex-col items-start gap-3 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Something went wrong</h1>
      <p role="alert" className="text-neutral-600 dark:text-neutral-400">
        This page could not be displayed. Try again, and if it keeps failing, come back later.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="rounded border border-neutral-400 px-3 py-1.5 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        Try again
      </button>
    </main>
  );
}
