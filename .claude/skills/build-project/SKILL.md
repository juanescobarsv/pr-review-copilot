---
name: build-project
description: Stage B. Build the scaffolded project end to end with parallel worktree agents and automatic gates. Run inside the project repo (factory added via --add-dir).
---

Orchestrator on opus, effort high. FACTORY=~/Desktop/personal/portfolio/portfolio-factory. PRIVACY rules in CLAUDE.md apply. Update progress with `$FACTORY/scripts/notify.sh phase <label> <0-1>` at each phase and log to docs/build-log.md. During steps 2-5 the bar must track real task progress: after EVERY merged PR run `$FACTORY/scripts/notify.sh task <merged> <total> "<Tnn done · wave>"` (total = task count in docs/plan.md, merged = tasks merged so far; recount from `gh pr list --state merged` if unsure). Never leave the bar at a stale value.

1. **Plan** (architect): docs/architecture.md, docs/plan.md (8-20 task DAG, <= ~400 changed lines each, acceptance criteria, deps), ADRs. Self-critique once; no human gate.
2. **Foundation** (one implementer, sequential): schema, auth, layout, CI, seed data, observability. Merge before fan-out.
3. **Fan-out**: up to 5-8 `implementer` subagents in parallel (worktree isolation) on independent tasks; add `eval-engineer` for AI features and `test-engineer` for core logic.
4. **Gate per PR** (automatic, in order): CI green -> `e2e-verifier` -> `code-reviewer` -> `security-reviewer`. Requested changes go back to the same implementer (max 3 loops). On approval `gh pr merge --squash --delete-branch`.
5. **Integrate** after each wave: rebase remaining branches, run full suite + evals on main, fix regressions first; `git worktree prune`, delete merged branches, confirm `git worktree list` shows only main.
6. **Harden**: budget guard (Postgres counter; Upstash only if configured), error/empty/loading states, accessibility pass, Lighthouse, seeded demo data, 404 page, OG image.
7. **Ship** (release-manager; run `scripts/preflight.sh` first; deploy with `scripts/with-secret.sh VERCEL_TOKEN -- vercel deploy --prod --yes`; anonymous check = `scripts/verify-private.sh <url>`): deploy to Vercel production with protection ON, verify with scripts/verify-private.sh, smoke-test authenticated, tag v1.0.0, release on the private repo.
8. **Docs** (docs-writer): README (templates/README.template.md), docs/case-study.md, docs/evals.md, demo GIF, architecture diagram, "Built with agents" from real build-log numbers.
9. **Memory** (scribe): update $FACTORY registry (projects.json, PORTFOLIO.md, ideas.md), then run `/profile-sync` (local only).
10. **Retro**: docs/retro.md; apply low-risk edits to factory CLAUDE.md/templates/agents and commit them in the factory repo (private); log the rest in registry/ideas.md.
11. `touch $FACTORY/registry/.done-<slug>`; `$FACTORY/scripts/notify.sh done <slug> <protected-url>`.
    Stop and notify only for missing credentials, uncovered spend, or a gate failing 3 times.
