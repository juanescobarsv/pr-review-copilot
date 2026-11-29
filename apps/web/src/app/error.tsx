"use client";

import { PageBody } from "@/components/ui/page-header";
import { buttonClass } from "@/components/ui/states";

// Fixed copy only: the thrown value may carry upstream or database text, so it is never rendered.
export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <PageBody>
      <section className="flex max-w-lg flex-col items-start gap-2 rounded-panel border border-line bg-surface p-6">
        <h1 className="flex items-center gap-2 text-stat font-semibold tracking-tight">
          <span aria-hidden="true" className="text-critical-fg">
            ✕
          </span>
          Something went wrong
        </h1>
        <p role="alert" className="text-sm text-fg-2">
          This page could not be displayed. Try again, and if it keeps failing, come back later.
        </p>
        <button
          type="button"
          onClick={() => retry()}
          className={`${buttonClass("secondary")} mt-2`}
        >
          Try again
        </button>
      </section>
    </PageBody>
  );
}
