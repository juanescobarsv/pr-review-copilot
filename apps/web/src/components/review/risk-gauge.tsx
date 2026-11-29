import { RiskDial } from "@/components/ui/risk-dial";

/** 0-100 risk score: the shared dial (ARIA meter named "Risk score" with a visible label). */
export function RiskGauge({ score }: { score: number }) {
  return <RiskDial score={score} />;
}
