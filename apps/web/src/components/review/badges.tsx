import type { FindingCategory, Severity } from "@prc/shared";
import { StatusPill, Tag, type Tone } from "@/components/ui/status-pill";
import { revealHidden } from "./reveal-hidden";

const SEVERITY: Record<Severity, { label: string; icon: string; tone: Tone }> = {
  critical: { label: "Critical", icon: "◆", tone: "critical" },
  major: { label: "Major", icon: "▲", tone: "serious" },
  minor: { label: "Minor", icon: "●", tone: "warning" },
  info: { label: "Info", icon: "○", tone: "neutral" },
};

/** Severity is conveyed by an icon and a text label as well as by colour. */
export function SeverityBadge({ severity }: { severity: Severity }) {
  const s = Object.hasOwn(SEVERITY, severity)
    ? SEVERITY[severity]
    : { ...SEVERITY.info, label: "Unknown" };
  return <StatusPill tone={s.tone} icon={s.icon} label={s.label} />;
}

export function CategoryBadge({ category }: { category: FindingCategory }) {
  return <Tag>{revealHidden(String(category))}</Tag>;
}
