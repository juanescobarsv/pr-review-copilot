# Demo script (GIF and 60-second walkthrough storyboard)

2026-12-24: the GIF, the walkthrough and the screenshots were captured again after the replay was relabelled as a synthetic sample.

v1.3.1 (2026-11-30): `pnpm demo` serves the seeded production build in replay mode; `pnpm demo:media` (`scripts/capture-demo.mjs`) records `docs/demo.gif` (6 frames, 9 s, 800 px wide) and the scripted `docs/walkthrough.webm` (about 60 s, 1280x800, dark theme) from it. The walkthrough follows the steps below with holds of 9, 8, 12, 14, 9 and 8 s.

v1.2 (2026-11-28): no GIF encoder is installed (no ffmpeg, ImageMagick or Pillow), so this storyboard was captured as a six-frame screenshot sequence in `docs/screenshots/demo/` (Playwright, 1280x800, light, `next start`, fresh seeded database, replay engine). A GIF of at most 10 s can be cut from the same steps once an encoder is available. Record against a local `next start` with the seeded database and `REVIEW_ENGINE=replay` (or a funded key for a live take). Keep it under 30 seconds, 1280x800.

1. Dashboard (`/`): show the budget card and the Haiku versus Sonnet table; note the "Seed data" labels. 3 s.
2. Playground (`/playground`): leave the synthetic coupon sample selected and click "Run review". 2 s.
3. Trace: let tool calls stream in; the first progress text appears within 2 s. 6 s.
4. Findings: scroll to the critical comment at `src/coupons/repository.ts:9` and the risk gauge. 5 s.
5. Post panel: show the "Post review" region (COMMENT-only, allowlisted repo); do not post. 3 s.
6. Run detail: open the "run-link" to `/runs/[id]` to show it persisted. 4 s.
7. Evals (`/evals`): show the held-out table and the `review-v4` dev-set baselines (provider `claude-cli`). 3 s.

Save as `docs/demo.gif` and add it under the README banner. Never record the Vercel login, tokens or `.env`.

## Captured frames (v1.3, Precision Console, dark theme, 1440x900)

| Frame | Step                                                                           | File                                      |
| ----- | ------------------------------------------------------------------------------ | ----------------------------------------- |
| 1     | Dashboard with labelled seed runs                                              | `docs/screenshots/demo/01-dashboard.png`  |
| 2     | Playground, synthetic coupon sample selected                                   | `docs/screenshots/demo/02-playground.png` |
| 3     | Tool trace of the finished replay (the replay is too fast to catch mid-stream) | `docs/screenshots/demo/03-tool-trace.png` |
| 4     | Risk score and the critical SQL-injection finding                              | `docs/screenshots/demo/04-findings.png`   |
| 5     | Run detail page for the persisted run                                          | `docs/screenshots/demo/05-run-detail.png` |
| 6     | Evals: real baselines vs targets and the per-case pass/fail heatmap            | `docs/screenshots/demo/06-evals.png`      |
