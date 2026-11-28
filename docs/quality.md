# Quality measurements

Real measurements of the production build (`pnpm build` then `next start`), taken locally on 2026-11-28 against the seeded database with the replay engine. Re-measure after UI changes and update this page.

## Accessibility (axe-core)

`apps/web/e2e/a11y.spec.ts` runs axe-core 4.14 (`@axe-core/playwright`) with the WCAG 2.0, 2.1 and 2.2 A and AA rule tags, in light and dark color schemes, on every route: `/`, `/playground`, `/evals`, a run detail page, the 404 page, and the Playground after a finished recorded review (trace, findings and post panel on screen). It asserts zero violations and that axe evaluated more than 10 rules on each page, so an empty scan cannot pass.

Result: **0 violations** on all 6 page states in both color schemes. The spec also checks what axe does not cover: one `h1` and one main navigation per page, named controls, and a visible keyboard focus ring.

## Lighthouse 13.6 (production build, local)

| Route         | Mode    | Performance | Accessibility | Best practices | SEO | LCP   | TBT   | CLS |
| ------------- | ------- | ----------- | ------------- | -------------- | --- | ----- | ----- | --- |
| `/`           | mobile  | 100         | 100           | 100            | 60  | 0.8 s | 20 ms | 0   |
| `/playground` | mobile  | 100         | 100           | 100            | 60  | 0.8 s | 30 ms | 0   |
| `/evals`      | mobile  | 100         | 100           | 100            | 60  | 0.8 s | 20 ms | 0   |
| `/runs/<id>`  | mobile  | 95          | 100           | 100            | 60  | 3.0 s | 30 ms | 0   |
| `/`           | desktop | 100         | 100           | 100            | 60  | 0.2 s | 0 ms  | 0   |
| `/playground` | desktop | 100         | 100           | 100            | 60  | 0.2 s | 0 ms  | 0   |
| `/evals`      | desktop | 100         | 100           | 100            | 60  | 0.2 s | 0 ms  | 0   |
| `/runs/<id>`  | desktop | 100         | 100           | 100            | 60  | 0.6 s | 0 ms  | 0   |

Mobile is Lighthouse's default (simulated slow 4G and a 4x CPU slowdown); desktop uses `--preset=desktop`. Command: `CHROME_PATH=<Playwright Chromium> npx -y lighthouse@13.6.0 <url> [--preset=desktop] --chrome-flags="--headless=new"`.

- **SEO 60 is intentional.** The only failing audit is `is-crawlable`: the app sets `noindex` because the demo is private.
- **The 404 page has no Lighthouse score.** Lighthouse refuses to score a document with a non-200 status; axe covers that page.
- **Fixed in v1.2:** the Playground's mobile layout shift. Its loading skeleton was `h-64` (256 px) while the loaded budget line and form are 444 px tall below the `sm` breakpoint and 324 px from it. Before the fix, mobile scored 94 with CLS 0.08 and LCP 2.9 s. With the skeleton sized to match, it scores 100 with CLS 0 and LCP 0.8 s.
- **Run detail mobile LCP (3.0 s).** The LCP element is the run's `h1`, which depends on run data and so streams inside a Suspense boundary. Measured render delay was 363 ms: React 19.3 batches streamed reveals and waits up to about 300 ms before swapping (see docs/retro.md, T33), and simulated mobile throttling stretches that delay. Desktop LCP is 0.6 s. Not changed, because a static heading outside the boundary would lose the run name.
