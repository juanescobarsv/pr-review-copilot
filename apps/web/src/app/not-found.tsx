import type { Metadata } from "next";
import Link from "next/link";

// Next adds `noindex` to not-found pages itself; stating it here replaces the layout's tag.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-3 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-neutral-600 dark:text-neutral-400">
        That page does not exist.{" "}
        <Link href="/" className="underline">
          Back to the dashboard
        </Link>
        .
      </p>
    </main>
  );
}
