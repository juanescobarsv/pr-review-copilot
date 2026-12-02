/**
 * Public demo mode (ADR-056). Fails closed: any value except unset, empty, "0" or "false" turns it
 * on, so a typo such as `PUBLIC_DEMO=true` never leaves a public deployment writable.
 */
export function isPublicDemo(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.PUBLIC_DEMO?.trim().toLowerCase();
  return v !== undefined && v !== "" && v !== "0" && v !== "false";
}

/** The one body every refused mutation returns. */
export const DEMO_READ_ONLY_BODY = { error: "demo_read_only" } as const;
