# Eval dataset v1

Seeded pull requests against a small TypeScript order service (ADR-021).

- `base/`: the order service every PR starts from (about 14 files, never compiled in this repo).
- `cases/<id>/head/`: files the PR adds or replaces; everything else is inherited from `base/`.
  `case.json` may list `deleted` base files.
- `cases/<id>/case.json`: PR metadata, `flags` (`sample`, `smoke`, `sandbox`), past review
  comments, authors and the planted-defect `labels`.
- `dataset.json`: expected totals and the list of cases. `complete: false` until all 24 PRs exist.

Unified patches are computed from `base` and `head` by `FixtureGitHubAdapter`
(`@prc/mcp-server/github`), so label line numbers refer to new-side lines of the head file and can
never drift from the diff. A label range must lie inside one diff hunk.

Do not reformat these files: `evals/dataset/` is in `.prettierignore` so labelled lines stay put.
Fake secrets in cases must not match real provider token formats.

Cases so far: `coupon-redemption` (sample, smoke, sandbox): SQL built by string interpolation
(critical, security), a non-atomic check-then-update on the redemption count (major, bug) and no
test for the expired-coupon branch (minor, test).
