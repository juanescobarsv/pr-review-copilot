/**
 * Bullet bar: score as a filled bar, target as a tick. `meets` adds a check or cross label so the
 * comparison never depends on the tick position alone. Values are 0-1.
 */
export function ScoreBar({
  value,
  target,
  label,
  metric,
}: {
  value: number;
  target?: number;
  label: string;
  /** Sets `data-metric` on the number, so tests can read the bare value. */
  metric?: string;
}) {
  const v = Math.min(1, Math.max(0, value));
  // Compare what the reader sees: the score rounded to three decimals.
  const shown = Math.round(value * 1000) / 1000;
  const meets = target === undefined ? null : shown >= target;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span data-metric={metric} className="w-11 text-right font-mono tabular-nums">
        {value.toFixed(3)}
      </span>
      <span
        role="img"
        aria-label={`${label} ${value.toFixed(3)}${target === undefined ? "" : `, target ${target.toFixed(2)}, ${meets ? "met" : "not met"}`}`}
        className="relative h-1.5 w-14 rounded-full bg-track"
      >
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-accent"
          style={{ width: `${v * 100}%` }}
        />
        {target !== undefined ? (
          <span
            data-testid="score-target"
            className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-fg"
            style={{ left: `calc(${Math.min(1, target) * 100}% - 1px)` }}
          />
        ) : null}
      </span>
      {meets === null ? null : (
        <span aria-hidden="true" className={`text-2xs ${meets ? "text-good-fg" : "text-fg-3"}`}>
          {meets ? "✓ met" : "✕ below"}
        </span>
      )}
    </span>
  );
}
