import type { Tone } from "./status-pill";

export interface RiskBand {
  key: "low" | "moderate" | "high" | "critical";
  label: string;
  tone: Tone;
  icon: string;
  /** Tailwind fill class for bars and arcs (shared status color). */
  fill: string;
  stroke: string;
}

const BANDS: RiskBand[] = [
  {
    key: "critical",
    label: "Critical",
    tone: "critical",
    icon: "◆",
    fill: "bg-critical",
    stroke: "stroke-critical",
  },
  {
    key: "high",
    label: "High",
    tone: "serious",
    icon: "▲",
    fill: "bg-serious",
    stroke: "stroke-serious",
  },
  {
    key: "moderate",
    label: "Moderate",
    tone: "warning",
    icon: "◐",
    fill: "bg-warning",
    stroke: "stroke-warning",
  },
  { key: "low", label: "Low", tone: "good", icon: "●", fill: "bg-good", stroke: "stroke-good" },
];

export const clampScore = (score: number): number => Math.min(100, Math.max(0, Math.round(score)));

/** Risk bands: 0-24 low, 25-49 moderate, 50-74 high, 75-100 critical. */
export function riskBand(score: number): RiskBand {
  const s = clampScore(score);
  if (s >= 75) return BANDS[0]!;
  if (s >= 50) return BANDS[1]!;
  if (s >= 25) return BANDS[2]!;
  return BANDS[3]!;
}
