export interface BarDatum {
  label: string;
  value: number | null;
  /** Text shown at the bar end, also the accessible value. */
  text: string;
  /** Series key: picks the colour; the label always names the series too. */
  series: "haiku" | "sonnet";
}

const FILL = {
  haiku: "bg-series-haiku",
  sonnet: "bg-series-sonnet",
} as const;

/** Horizontal bars from zero with direct value labels; the caption names the measure. HTML/CSS so text stays 12px. */
export function BarChart({ title, data }: { title: string; data: BarDatum[] }) {
  const max = Math.max(0, ...data.map((d) => d.value ?? 0));
  const summary = data.map((d) => `${d.label} ${d.text}`).join("; ");
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 text-xs font-medium text-fg-2">{title}</figcaption>
      <div role="img" aria-label={`${title}: ${summary}`} className="flex flex-col gap-1.5">
        {data.map((d) => {
          const pct = max > 0 && d.value !== null ? Math.max(1, (d.value / max) * 100) : 0;
          return (
            <div
              key={d.label}
              aria-hidden="true"
              className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 text-xs"
            >
              <span className="truncate text-right whitespace-nowrap text-fg-2">{d.label}</span>
              <span className="h-3 rounded-tag bg-track">
                <span
                  className={`block h-full rounded-tag ${FILL[d.series]}`}
                  style={{ width: `${pct}%` }}
                />
              </span>
              <span className="font-mono whitespace-nowrap tabular-nums text-fg">{d.text}</span>
            </div>
          );
        })}
      </div>
    </figure>
  );
}
