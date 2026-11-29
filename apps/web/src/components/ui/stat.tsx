import type { ReactNode } from "react";

/** Row of stats sharing one hairline frame; children are `Stat`s. Wraps to two columns on phones. */
export function StatGroup({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <dl
      aria-label={label}
      className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-line bg-line sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]"
    >
      {children}
    </dl>
  );
}

/** One metric: label, big Geist Mono value, optional unit and note. */
export function Stat({
  label,
  value,
  unit,
  note,
  testId,
}: {
  label: string;
  value: string;
  unit?: string;
  note?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 bg-surface px-3 py-2.5">
      <dt className="text-xs text-fg-2">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-1.5">
        <span data-testid={testId} className="font-mono text-stat font-medium tabular-nums text-fg">
          {value}
        </span>
        {unit ? <span className="font-mono text-xs text-fg-3">{unit}</span> : null}
      </dd>
      {note ? <dd className="text-2xs text-fg-3">{note}</dd> : null}
    </div>
  );
}
