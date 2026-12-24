import { connection } from "next/server";
import { isPublicDemo } from "@/lib/demo/mode";

export const DEMO_BANNER_TEXT = "Public demo: read-only, no live model calls";

/** Read per request: under cacheComponents a build-time read would bake the mode into the page. */
export async function DemoBanner() {
  await connection();
  if (!isPublicDemo()) return null;
  return (
    <div
      role="status"
      data-testid="demo-banner"
      className="sticky top-0 z-40 border-b border-line-strong bg-raised px-3 py-1.5 text-center text-xs font-medium text-fg"
    >
      {DEMO_BANNER_TEXT}
    </div>
  );
}
