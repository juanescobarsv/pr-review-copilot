import { useId } from "react";

export function riskLevel(score: number): { label: string; bar: string } {
  if (score >= 75) return { label: "Critical risk", bar: "bg-red-700" };
  if (score >= 50) return { label: "High risk", bar: "bg-orange-600" };
  if (score >= 25) return { label: "Moderate risk", bar: "bg-yellow-500" };
  return { label: "Low risk", bar: "bg-green-700" };
}

/** 0-100 gauge exposed as an ARIA meter with a visible text value. */
export function RiskGauge({ score }: { score: number }) {
  const labelId = useId();
  const value = Math.min(100, Math.max(0, Math.round(score)));
  const level = riskLevel(value);
  return (
    <div className="w-full max-w-sm">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span id={labelId} className="text-sm font-medium">
          Risk score
        </span>
        <span className="text-lg font-bold tabular-nums">
          {value}
          <span className="text-sm font-normal"> / 100</span>
        </span>
      </div>
      <div
        role="meter"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value} out of 100, ${level.label.toLowerCase()}`}
        className="h-3 w-full overflow-hidden rounded bg-black/10 dark:bg-white/15"
      >
        <div className={`h-full ${level.bar}`} style={{ width: `${value}%` }} />
      </div>
      <p className="mt-1 text-xs font-medium">{level.label}</p>
    </div>
  );
}
