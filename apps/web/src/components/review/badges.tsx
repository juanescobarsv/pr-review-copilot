import type { FindingCategory, Severity } from "@prc/shared";
import { revealHidden } from "./reveal-hidden";

const SEVERITY: Record<Severity, { label: string; icon: string; cls: string }> = {
  critical: {
    label: "Critical",
    icon: "▲▲",
    cls: "border-red-700 bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100",
  },
  major: {
    label: "Major",
    icon: "▲",
    cls: "border-orange-700 bg-orange-50 text-orange-900 dark:bg-orange-950 dark:text-orange-100",
  },
  minor: {
    label: "Minor",
    icon: "●",
    cls: "border-yellow-700 bg-yellow-50 text-yellow-900 dark:bg-yellow-950 dark:text-yellow-100",
  },
  info: {
    label: "Info",
    icon: "○",
    cls: "border-slate-500 bg-slate-50 text-slate-800 dark:bg-slate-900 dark:text-slate-100",
  },
};

/** Severity is conveyed by text and a shape glyph as well as by colour. */
export function SeverityBadge({ severity }: { severity: Severity }) {
  const s = Object.hasOwn(SEVERITY, severity)
    ? SEVERITY[severity]
    : { ...SEVERITY.info, label: "Unknown" };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-semibold ${s.cls}`}
    >
      <span aria-hidden="true">{s.icon}</span>
      {s.label}
    </span>
  );
}

export function CategoryBadge({ category }: { category: FindingCategory }) {
  return (
    <span className="inline-flex rounded border border-slate-400 px-1.5 py-0.5 text-xs capitalize">
      {revealHidden(String(category))}
    </span>
  );
}
