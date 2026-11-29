import { useId } from "react";
import { clampScore, riskBand } from "./risk";
import { StatusPill } from "./status-pill";

const R = 34;
const SWEEP = 270;
const CIRC = 2 * Math.PI * R;
const ARC = (CIRC * SWEEP) / 360;

/**
 * Risk dial (from direction C, flat): a 270 degree arc in the band's status color with a big Geist
 * Mono numeral, plus the band as icon and label. Exposed as one ARIA meter; the SVG is decorative.
 */
export function RiskDial({ score, label = "Risk score" }: { score: number; label?: string }) {
  const id = useId();
  const value = clampScore(score);
  const band = riskBand(value);
  return (
    <div className="flex items-center gap-3">
      <div
        role="meter"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value} out of 100, ${band.label.toLowerCase()} risk`}
        className="relative size-24 shrink-0"
      >
        <svg viewBox="0 0 80 80" aria-hidden="true" className="size-full -rotate-[225deg]">
          <circle
            cx="40"
            cy="40"
            r={R}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${ARC} ${CIRC}`}
            className="stroke-track"
          />
          {value > 0 ? (
            <circle
              cx="40"
              cy="40"
              r={R}
              fill="none"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={`${(ARC * value) / 100} ${CIRC}`}
              className={band.stroke}
              data-testid="risk-dial-arc"
            />
          ) : null}
        </svg>
        <span className="absolute inset-0 grid place-items-center font-mono text-score leading-none font-semibold tabular-nums">
          {value}
        </span>
      </div>
      <div className="flex flex-col gap-0.5">
        <span id={id} className="text-xs text-fg-2">
          {label}
        </span>
        <span className="font-mono text-xs text-fg-3">/ 100</span>
        <StatusPill tone={band.tone} icon={band.icon} label={`${band.label} risk`} />
      </div>
    </div>
  );
}
