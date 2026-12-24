import { EVAL_TARGETS, type EvalRunSummary } from "@prc/shared";

export const BADGE_LABEL = "evals";
export const PENDING_MESSAGE = "baseline pending";

const COLORS = { pending: "#9f9f9f", met: "#2e7d32", missed: "#c25e00" } as const;

export interface Badge {
  label: string;
  message: string;
  color: string;
}

/**
 * The badge for the published Haiku dev-set (v1) result: unfiltered F1 and whether recall and precision meet the PRD
 * targets, or "baseline pending" when no real result is published. Never takes a hand-written
 * number: the input is a validated summary.
 */
export function badgeFor(haiku: EvalRunSummary | null): Badge {
  if (haiku === null)
    return { label: BADGE_LABEL, message: PENDING_MESSAGE, color: COLORS.pending };
  const m = haiku.metrics;
  const t = EVAL_TARGETS[haiku.model];
  const met = m.recall >= t.recall && m.precision >= t.precision;
  return {
    label: BADGE_LABEL,
    message: `haiku dev-set F1 ${(m.f1 * 100).toFixed(0)}%`,
    color: met ? COLORS.met : COLORS.missed,
  };
}

const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

/** Approximate width of 11px Verdana text, so the badge needs no font metrics at build time. */
const textWidth = (s: string) => Math.round(s.length * 6.5 + 10);

/** A flat, static SVG badge (shields.io layout), deterministic for the same input. */
export function renderBadge(badge: Badge): string {
  const lw = textWidth(badge.label);
  const mw = textWidth(badge.message);
  const w = lw + mw;
  const label = escapeXml(badge.label);
  const message = escapeXml(badge.message);
  const color = /^#[0-9a-f]{6}$/i.test(badge.color) ? badge.color : COLORS.pending;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(w)}" height="20" role="img" aria-label="${label}: ${message}">`,
    `<title>${label}: ${message}</title>`,
    `<rect width="${String(lw)}" height="20" fill="#555"/>`,
    `<rect x="${String(lw)}" width="${String(mw)}" height="20" fill="${color}"/>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">`,
    `<text x="${String(lw / 2)}" y="14">${label}</text>`,
    `<text x="${String(lw + mw / 2)}" y="14">${message}</text>`,
    `</g>`,
    `</svg>`,
    "",
  ].join("\n");
}
