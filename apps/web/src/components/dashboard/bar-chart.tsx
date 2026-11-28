export interface BarDatum {
  label: string;
  value: number | null;
  /** Text shown at the bar end, also the accessible value. */
  text: string;
  /** Series key: picks the colour; the label always names the series too. */
  series: "haiku" | "sonnet";
}

const FILL = {
  haiku: "fill-blue-700 dark:fill-blue-400",
  sonnet: "fill-amber-700 dark:fill-amber-400",
} as const;

const ROW = 28;
const LABEL_W = 110;
const BAR_W = 300;
const TEXT_W = 70;

/** Horizontal bars from zero with direct value labels; the caption names the measure. */
export function BarChart({ title, data }: { title: string; data: BarDatum[] }) {
  const max = Math.max(0, ...data.map((d) => d.value ?? 0));
  const height = data.length * ROW + 4;
  const width = LABEL_W + BAR_W + TEXT_W;
  const summary = data.map((d) => `${d.label} ${d.text}`).join("; ");
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 text-sm font-medium">{title}</figcaption>
      <svg
        role="img"
        aria-label={`${title}: ${summary}`}
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full max-w-xl"
      >
        {data.map((d, i) => {
          const w = max > 0 && d.value !== null ? Math.max(2, (d.value / max) * BAR_W) : 0;
          const y = i * ROW + 2;
          return (
            <g key={d.label}>
              <text
                x={LABEL_W - 8}
                y={y + 15}
                textAnchor="end"
                className="fill-neutral-700 text-[12px] dark:fill-neutral-300"
              >
                {d.label}
              </text>
              <rect
                x={LABEL_W}
                y={y + 3}
                width={w}
                height={ROW - 10}
                rx={2}
                className={FILL[d.series]}
              />
              <text
                x={LABEL_W + w + 6}
                y={y + 15}
                className="fill-neutral-900 text-[12px] dark:fill-neutral-100"
              >
                {d.text}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
