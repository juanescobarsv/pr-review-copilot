import type { Metadata } from "next";
import Link from "next/link";
import { PageBody } from "@/components/ui/page-header";
import { buttonClass } from "@/components/ui/states";

// Next adds `noindex` to not-found pages itself; stating it here replaces the layout's tag.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <PageBody>
      <section className="flex max-w-lg flex-col items-start gap-2 rounded-panel border border-line bg-surface p-6">
        <p className="font-mono text-xs text-fg-3">404</p>
        <h1 className="text-stat font-semibold tracking-tight">Page not found</h1>
        <p className="text-sm text-fg-2">That page does not exist.</p>
        <Link href="/" className={`${buttonClass("secondary")} mt-2`}>
          Back to the dashboard
        </Link>
      </section>
    </PageBody>
  );
}
