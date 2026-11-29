import { clampScore, riskBand } from "./risk";
import { StatusPill } from "./status-pill";

/** Inline table meter: mono score, a short bar and the band as icon plus label. ARIA meter. */
export function RiskMeter({ score }: { score: number | null }) {
  if (score === null) return <span className="font-mono text-fg-3">n/a</span>;
  const value = clampScore(score);
  const band = riskBand(value);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="w-6 text-right font-mono tabular-nums">{value}</span>
      <span
        role="meter"
        aria-label="Risk score"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value} out of 100, ${band.label.toLowerCase()} risk`}
        className="h-1 w-11 overflow-hidden rounded-full bg-track"
      >
        <span className={`block h-full ${band.fill}`} style={{ width: `${value}%` }} />
      </span>
      <StatusPill tone={band.tone} icon={band.icon} label={band.label} />
    </span>
  );
}
