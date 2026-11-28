# Demo script (GIF storyboard)

For a later recording; ffmpeg was not available during the docs phase, so the README uses screenshots. Record against a local `next start` with the seeded database and `REVIEW_ENGINE=replay` (or a funded key for a live take). Keep it under 30 seconds, 1280x800.

1. Dashboard (`/`): show the budget card and the Haiku versus Sonnet table; note the "Seed data" labels. 3 s.
2. Playground (`/playground`): leave the recorded coupon sample selected and click "Run review". 2 s.
3. Trace: let tool calls stream in; the first progress text appears within 2 s. 6 s.
4. Findings: scroll to the critical comment at `src/coupons/repository.ts:9` and the risk gauge. 5 s.
5. Post panel: show the "Post review" region (COMMENT-only, allowlisted repo); do not post. 3 s.
6. Run detail: open the "run-link" to `/runs/[id]` to show it persisted. 4 s.
7. Evals (`/evals`): show the "baseline pending" state honestly. 3 s.

Save as `docs/demo.gif` and add it under the README banner. Never record the Vercel login, tokens or `.env`.
