# Quality measurements

Real measurements of the production build (`pnpm build` then `next start`), taken locally on 2026-11-29 (v1.3, Precision Console redesign) against the seeded database with the replay engine. Re-measure after UI changes and update this page. The v1.2 numbers are kept at the end for comparison.

## Accessibility (axe-core)

`apps/web/e2e/a11y.spec.ts` runs axe-core 4.14 (`@axe-core/playwright`) with the WCAG 2.0, 2.1 and 2.2 A and AA rule tags:

- every route (`/`, `/playground`, `/evals`, a run detail page, the 404 page) and the Playground after a finished recorded review, in light and dark color schemes;
- a theme pinned with the toggle against the opposite system theme (light pinned over a dark system), including a reload, which must keep the pinned theme before hydration;
- `/`, `/playground`, `/evals` and a run detail page at 390 px, which must also have no horizontal page scroll.

Each scan asserts zero violations and that axe evaluated more than 10 rules, so an empty scan cannot pass.

Result: **0 violations** in every state. The spec also checks what axe does not cover: one `h1`, one `main` and one main navigation per page, named controls, unique ids, and a visible keyboard focus ring.

Contrast is designed in, not patched: status text colors are defined per theme in `globals.css` so every label passes AA on the page, panel and raised backgrounds (lowest text pair: secondary-muted text on the raised surface, 4.54:1 in dark).

## Lighthouse 13.6 (production build, local)

| Route         | Mode    | Performance | Accessibility | Best practices | SEO | LCP   | TBT   | CLS |
| ------------- | ------- | ----------- | ------------- | -------------- | --- | ----- | ----- | --- |
| `/`           | mobile  | 100         | 100           | 100            | 60  | 0.9 s | 20 ms | 0   |
| `/playground` | mobile  | 100         | 100           | 100            | 60  | 0.8 s | 30 ms | 0   |
| `/evals`      | mobile  | 100         | 100           | 100            | 60  | 0.9 s | 20 ms | 0   |
| `/runs/<id>`  | mobile  | 100         | 100           | 100            | 60  | 0.9 s | 30 ms | 0   |
| `/`           | desktop | 100         | 100           | 100            | 60  | 0.7 s | 0 ms  | 0   |
| `/playground` | desktop | 100         | 100           | 100            | 60  | 0.2 s | 0 ms  | 0   |
| `/evals`      | desktop | 100         | 100           | 100            | 60  | 0.7 s | 0 ms  | 0   |
| `/runs/<id>`  | desktop | 100         | 100           | 100            | 60  | 0.6 s | 0 ms  | 0   |

Mobile is Lighthouse's default (simulated slow 4G and a 4x CPU slowdown); desktop uses `--preset=desktop`. Command: `CHROME_PATH=<Playwright Chromium> npx -y lighthouse@13.6.0 <url> [--preset=desktop] --chrome-flags="--headless=new"`. Scores move by about one point between runs.

- **SEO 60 reflects the private setup of that date.** The only failing audit was `is-crawlable`: every page was `noindex`. Private deployments still are; the public demo (`PUBLIC_DEMO=1`) has been indexable since 2026-12, and its SEO score has not been re-measured.
- **The 404 page has no Lighthouse score.** Lighthouse refuses to score a document with a non-200 status; axe covers that page.
- **What the mobile LCP measures, honestly.** The redesign made page titles 20 px (the design system's type scale), so on the Playground and run detail the largest text became streamed content: the budget line (LCP 2.9 s, performance 95-96) and the run's `h1` (LCP 3.0-3.2 s, performance 93-95). Both pages now open with a short static intro paragraph that paints with the shell, and that paragraph is the LCP element (0.8-0.9 s). The streamed data itself still appears after React's batched Suspense reveal (render delay about 360 ms on the Playground and 720 ms on run detail under mobile throttling; see docs/retro.md, T33). The intros are real orientation copy, but the score change comes from which element is largest, not from faster data.
- **No layout shift.** Every loading skeleton is sized to the loaded layout at each breakpoint (measured in Chromium), so CLS is 0 on every route.

## v1.2 baseline (before the redesign)

Performance 100 on every route except run detail on mobile (95, LCP 3.0 s); accessibility and best practices 100; SEO 60. axe: 0 violations, light and dark. v1.2 fixed the Playground's mobile layout shift (CLS 0.08 to 0) by sizing its skeleton to the loaded form.
