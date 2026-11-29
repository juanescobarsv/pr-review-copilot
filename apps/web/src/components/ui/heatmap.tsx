export interface HeatmapCell {
  id: string;
  pass: boolean;
  /** Short reason shown to assistive tech and as a tooltip, e.g. "missed 1 of 2 labels". */
  detail?: string;
}

export interface HeatmapGroup {
  label: string;
  cells: readonly HeatmapCell[];
}

/**
 * Per-case pass/fail heatmap grouped by category (from direction C, flat). Each cell carries an icon
 * (check or cross) and an accessible label, so pass and fail never depend on color.
 */
export function Heatmap({ groups, label }: { groups: readonly HeatmapGroup[]; label: string }) {
  const total = groups.reduce((n, g) => n + g.cells.length, 0);
  const passed = groups.reduce((n, g) => n + g.cells.filter((c) => c.pass).length, 0);
  return (
    <figure className="flex flex-col gap-3">
      <figcaption className="sr-only">
        {label}: {passed} of {total} passed
      </figcaption>
      {groups.map((g) => (
        <div key={g.label} className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3">
          <p className="w-28 shrink-0 pt-1 text-xs text-fg-2">
            {g.label}{" "}
            <span className="font-mono text-fg-3">
              {g.cells.filter((c) => c.pass).length}/{g.cells.length}
            </span>
          </p>
          <ul className="flex flex-wrap gap-1" aria-label={`${g.label} cases`}>
            {g.cells.map((c) => {
              const text = `${c.id} ${c.pass ? "passed" : "failed"}${c.detail ? `: ${c.detail}` : ""}`;
              return (
                <li
                  key={c.id}
                  title={text}
                  className={`grid h-7 w-9 place-items-center rounded-tag border font-mono text-2xs ${
                    c.pass
                      ? "border-line bg-raised text-good-fg"
                      : "border-critical bg-critical/15 text-critical-fg"
                  }`}
                >
                  <span aria-hidden="true">{c.pass ? "✓" : "✕"}</span>
                  <span className="sr-only">{text}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <p className="flex gap-3 text-2xs text-fg-2" aria-hidden="true">
        <span className="inline-flex items-center gap-1">
          <span className="text-good-fg">✓</span> pass
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="text-critical-fg">✕</span> fail
        </span>
      </p>
    </figure>
  );
}
