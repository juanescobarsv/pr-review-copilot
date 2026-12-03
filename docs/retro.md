# Retro: PR Review Copilot (v1.0.0, shipped 2026-11-28)

Facts only. Sources: orchestrator retro notes, docs/build-log.md.

## Outcome

- 35 merged PRs, 28 plan tasks (T01-T28), plus the Harden PR (#34).
- Live: https://pr-review-copilot-gilt.vercel.app (now public, read-only demo of recorded data; it was Deployment Protection on at v1.0.0).
- Live eval baseline PENDING: no API credit, spend $0.00 (ADR-027). Replay gate runs in CI.

## What went well

- Frozen Foundation contracts (packages/shared Zod schemas, env) let 5-8 parallel implementers work without contract drift.
- One lean combined code and security reviewer (sonnet, about 20 tool calls, blocks only on real bugs) caught real defects cheaply:
  ReDoS in IMPORT_RE (#25), ReDoS in the markdown link regex (#28), budget settlement holes (#24, fixed in #34), exactly-once reconcile.
- Replay engine and fixture adapter kept CI deterministic with zero API credit. The evals gate runs on replay; the live job skips without the secret.
- Ship prep ran in parallel with Harden: prod DB, env, protection and preview were verified before the final deploy.

## What went badly

- Token blow-up mid-build (about 91.7M tokens in about 1h). Causes: three long reviewers per PR, long briefs, multiple fix loops, re-reading large files.
  Fix applied to the plan: one lean reviewer, compact briefs, one fix loop maximum, reviewer reply at most 12 lines.
- A usage limit stopped all agents. Worktree isolation then blocked continuation agents from reaching old branches; WIP had to be committed onto branches by hand and agents relaunched.
- GitGuardian flagged secret-shaped literals (CI Postgres password, test fixtures) 3 times. PRs were recreated as squashed single commits (#5 superseded by #6).
- Cross-PR test coupling: T20's test hard-coded the 3-tool list, and the T18 merge turned main red (fixed in #31). A wall-clock fuzz test (400ms per body) flaked on CI runners (fixed in #33).
- Implementer agents hit the 70-turn limit on T27 and needed a "wrap up" nudge.
- A shared docker Postgres on :5432 was contended across parallel agents.
- drizzle-kit `db:migrate` cannot resolve drizzle-orm in the pnpm layout; prod was migrated with the orm migrator. `db:seed` needs shared and agent packages built first.

## Rules adopted

- Build secret-shaped test strings at runtime; CI database uses trust auth.
- Do not hard-code another task's registry or tool list in tests; derive it from the exported constant.
- No tight wall-clock thresholds in unit tests (at least 1.5s per case, explicit test timeout).
- Use a per-agent Postgres port (5433+N), or the shared instance read-only.
- After a merge that touches a package other open PRs test against, update those PRs' branches.

## Factory edits

Applied in the factory (low-risk): implementer test-hygiene rules (.claude/agents/implementer.md) and a secret-literal line in templates/project.CLAUDE.md.
Logged to registry/ideas.md, not applied: the lean-reviewer default, the one-fix-loop cap, the merge helper script, `gh pr update-branch` after merges, and the usage-limit recovery step (all in the build-project skill or scripts, which had uncommitted user edits).

## Ideas backlog

- Live eval baseline and real recordings once API credit exists.
- Sandbox repo sync with GITHUB_TOKEN (ADR-045, deferred).
- Diff view: needs changed-files in the RunDetail and stream contract.
- Per-IP rate limit (ADR-030 defers).
- metadataBase in the layout for an absolute OG URL.
- Fix drizzle-kit resolution; add a seed prebuild.

## v1.2: Playground "stuck on Loading" in the cmux browser (T33)

**Symptom.** In the cmux browser (dev mode), `/playground` kept its Loading skeleton. The streamed HTML contained the form, but the Suspense swap never ran and two hidden elements remained.

**Cause: an environment quirk, not an app bug.** React 19.3 batches streamed Suspense reveals. The inline `$RC` script swaps the fallback (`<template id="B:0">`) for the content (`<div hidden id="S:0">`) only inside `requestAnimationFrame`, using a timestamp `$RT` that is itself set in an rAF callback in the head. A webview that is not painting (a cmux browser pane that is occluded or in a background workspace) never fires rAF, so the swap waits until the pane paints. The two hidden elements are `S:0` and Next's empty metadata outlet.

**Evidence (2026-11-28, Next 16.4.6, React 19.3.0).** Playwright against `/playground`, measured 4 s after `load`:

| Build                     | rAF         | Hidden elements | Skeleton | Form visible |
| ------------------------- | ----------- | --------------- | -------- | ------------ |
| `next start` (production) | normal      | 1               | no       | yes          |
| `next start` (production) | never fires | 2               | yes      | no           |
| `next dev`                | normal      | 1               | no       | yes          |
| `next dev`                | never fires | 2               | yes      | no           |

The cmux browser, with the pane visible, loaded the form on both builds: cold load, reload and client navigation. The table proves the mechanism. That the stuck cmux pane was not painting is inferred, because it was not visible when the symptom appeared.

**Decision.** No code change. A normal browser tab paints, and a background tab reveals the content as soon as it paints, so users are not affected. Removing the Suspense boundary would trade streaming for a workaround that only helps non-painting webviews.

**Rule.** Before driving a page with `cmux browser`, keep its pane visible (for example `cmux browser <surface> focus-webview`). If a Suspense fallback is stuck, check `typeof $RT` in `eval` first: `"undefined"` means rAF has not fired.

## v1.2 retro (2026-11-28)

- Worked: clicking every route in a fresh clone found a real UX defect (T34) that CI could not, and a 3-case false-positive sample was enough to design a prompt change that more than doubled precision.
- Cost of the precision gain: recall fell by two labels, one of them major. Next round should target missed bugs without reopening the minor-comment flood.
- Learned: React 19.3 batches streamed Suspense reveals, so a non-painting webview stays on its fallback and Lighthouse mobile stretches data-dependent LCP.
- Mistakes: `git commit -a` swept two uncommitted owner files into T33 (stage by name); the e2e count in T37 came from a branch cut before T36 merged (count on `main`); the documented eval command could not complete a sequential run (run the documented command verbatim before publishing it).

## v1.3 retro (2026-11-29)

- Worked: foundation and primitives first (T40, T41), then four screen PRs in parallel worktrees on disjoint files. Each PR was gated by the orchestrator on a production build, the full e2e suite and screenshots at 390 and 1360 px before review, and that visual gate caught what CI could not: fixed min-heights leaving empty panels, SVG chart labels shrinking to about 7 px, a cramped eval table, a waterfall squeezed into a narrow column, an empty grid cell in the run stats.
- Learned: a design-scale change moves Lighthouse. With 20 px titles the largest mobile text became streamed content, so LCP followed the React batched reveal (2.9-3.2 s). A static intro line restored 100, and docs/quality.md says plainly that this changed the LCP element, not data speed.
- Learned: the T33 cmux quirk is visibility, not painting alone: `document.visibilityState` is `hidden` whenever the cmux window is off screen, even with the pane selected. Agents should check `visibilityState` before trusting a cmux render and ask the owner to bring the window forward.
- Mistakes: two orchestrator fix commits skipped prettier and failed CI's format check once (run `prettier --write` on every file touched, not only new ones); a test id on an element that also held an icon broke an exact-text e2e assertion (keep test ids on the text node's own element).
