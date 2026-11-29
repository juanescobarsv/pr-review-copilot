import type { TokenUsage } from "@prc/shared";

export interface UsageTickerProps {
  usage: TokenUsage;
  costUsd: number;
  /** 0..1 share of prompt tokens read from cache. */
  cacheReadShare: number;
}

const nf = new Intl.NumberFormat("en-US");

export function formatCost(usd: number): string {
  return `$${usd.toFixed(4)}`;
}

/** Cumulative counters. Not a live region itself: it updates every turn and would be noisy. */
export function UsageTicker({ usage, costUsd, cacheReadShare }: UsageTickerProps) {
  const items: [string, string][] = [
    ["Input tokens", nf.format(usage.inputTokens)],
    ["Output tokens", nf.format(usage.outputTokens)],
    ["Cache read", `${nf.format(usage.cacheReadTokens)} (${Math.round(cacheReadShare * 100)}%)`],
    ["Cost", formatCost(costUsd)],
  ];
  return (
    <dl
      aria-label="Usage"
      className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-line bg-line sm:grid-cols-4"
    >
      {items.map(([k, v]) => (
        <div key={k} className="flex min-w-0 flex-col gap-0.5 bg-surface px-3 py-2">
          <dt className="text-xs text-fg-2">{k}</dt>
          <dd className="font-mono text-sm font-medium break-words text-fg tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
