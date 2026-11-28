# Retro: PR Review Copilot (v1.0.0, shipped 2026-11-28)

Facts only. Sources: orchestrator retro notes, docs/build-log.md.

## Outcome

- 35 merged PRs, 28 plan tasks (T01-T28), plus the Harden PR (#34).
- Live: https://pr-review-copilot-gilt.vercel.app (Deployment Protection on, verify-private PASS).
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
