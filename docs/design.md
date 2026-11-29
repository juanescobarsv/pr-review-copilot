# Design: Precision Console (v1.3)

The UI follows the portfolio factory's **Precision Console** design system (direction A). The factory's
`design/precision-console.md` is the source of truth; this page records how this app applies it.

## Tokens

- `apps/web/src/app/tokens.css` is the factory file, copied verbatim. Do not edit it here.
- `apps/web/src/app/globals.css` layers app tokens on top and maps everything to Tailwind utilities:
  `bg-bg | bg-surface | bg-raised`, `border-line | border-line-strong`, `text-fg | text-fg-2 | text-fg-3`,
  `text-accent | bg-accent | text-on-accent`, `bg-track`, status text `text-{good,warning,serious,critical}-fg`,
  status fills `bg-{good,warning,serious,critical}`, series `{bg,text}-series-{haiku,sonnet,cache}`,
  radii `rounded-{code,tag,control,panel}`, type `text-{2xs,xs,sm,h2,stat,budget,score}` (11/12/13/15/20/28/40).
- Never hard-code hex in components, and never use Tailwind palette colors (`neutral-*`, `red-*`, ...).
- Status text colors are per theme so labels pass WCAG AA (lowest text pair 4.54:1). The shared status fills
  are for bars, cells and dots that sit next to a text label.

## Theme

Dark-first. `data-theme` on `<html>` pins light or dark; without it `prefers-color-scheme` decides. The sidebar
toggle (Auto / Light / Dark) stores the choice in `localStorage` (`prc-theme`); an inline head script applies
it before first paint. Tailwind's `dark:` variant follows the same rule.

## Shell

208 px sidebar from `md` (brand, `Main` navigation with `G D / G P / G E` hints, theme toggle), top bar below
`md` with 44 px touch targets. A skip link jumps to `#content`. Each page renders one `<main>` through
`PageBody` and one `h1` through `PageHeader`.

## Primitives (`apps/web/src/components/ui`)

Panel, DataTable, Stat, StatusPill, RiskMeter, RiskDial, Heatmap, ToolCallWaterfall, Kbd, Skeleton,
EmptyState, ErrorState, PageHeader/PageBody, `buttonClass`. Each has component tests next to it.

## Rules

1. Numerals, ids, code and file:line use Geist Mono (`font-mono`), with `tabular-nums` in tables.
2. No gradients, shadows, blur or glass. Depth is 1 px hairlines; selection is `bg-raised` plus a 2 px accent bar.
3. Status is always icon plus label, never color alone.
4. Motion: 120 ms linear color and background only; reduced motion turns it off.
5. Seed and sample data stay labelled in the UI.
6. Loading skeletons match the loaded layout (no layout shift), and empty and error states use the primitives.
