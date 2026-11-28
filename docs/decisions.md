# Decisions (ADR log)

## ADR-001 Monorepo: pnpm workspaces + Turborepo (2026-11-27)

PRD sets `repo_layout: monorepo`. `apps/web` (Next.js) + `packages/shared` (Zod contracts). An MCP server and eval runner join as `packages/*` when the plan needs them; no separate `apps/api` because Next.js route handlers cover the API surface.

## ADR-002 TypeScript pinned to 5.9.x, not 7.0 (2026-11-27)

TypeScript 7.0.2 (native compiler) is the npm `latest`, but typescript-eslint, Next.js typegen and Vitest compatibility with 7 is unverified (market scan). Pin 5.9.3 workspace-wide; revisit as an enhancement once the toolchain declares TS 7 support.

## ADR-003 Versions: latest stable at scaffold time (2026-11-27)

Next 16.4.6, React 19.3, Tailwind 4.3, Zod 4.6, Drizzle ORM 0.45 / kit 0.31, Vitest 5.1, Playwright 1.65, Turbo 2.11, @anthropic-ai/sdk 1.14, @anthropic-ai/claude-agent-sdk 0.3.332, @modelcontextprotocol/sdk 1.32, octokit 5. Source: registry/market/2026-11-27.md. 0.x packages (Agent SDK, Drizzle) get exact pins before Stage B ships.

## ADR-004 Node 22 LTS (2026-11-27)

Local toolchain and CI use `.nvmrc` = 22 (active LTS, matches dev machine). Node 24/26 are also LTS; bump when Vercel's default runtime and the local machine move.

## ADR-005 Budget guard in Postgres, no Upstash (2026-11-27)

The demo sits behind Vercel Deployment Protection, so per-IP rate limiting is low value. `daily_budget` table + `DAILY_BUDGET_USD` (default $3, plus 40 runs/day per PRD) is checked before every model call; per-run cost lands in `review_runs`.

## ADR-006 Neon HTTP driver for Drizzle (2026-11-27)

`drizzle-orm/neon-http` + `@neondatabase/serverless` suits short serverless requests on Vercel. Local dev can use Docker Compose (pgvector/pg17) by pointing DATABASE_URL at it.

## ADR-007 Project `.claude/` carries only project-relevant skills (2026-11-27)

Agents and settings are copied from the factory; skills `scaffold-project`, `market-scan` and `profile-sync` are factory-level and were left out to avoid running them from inside a project.

## ADR-008 DATABASE_URL not yet on Vercel (2026-11-27)

The Neon URL lives only in the local `.env` (written by neon-create.sh). The factory guard forbids Claude reading `.env`, and no token-wrapper path exists for this key yet, so the Vercel env var is added at the first DB-backed release (release-manager) via a factory script that pipes it without printing.

## ADR-009 No in-app auth; Vercel Deployment Protection is the boundary (2026-11-27)

Only the owner and people he grants Vercel access can reach the app (CLAUDE.md PRIVACY). Better Auth/Clerk would add surface without adding a user population. Revisit only if a non-Vercel-user audience is ever approved.

## ADR-010 Agent runtime decided by a spike (2026-11-27)

The Agent SDK spawns a `claude` CLI subprocess with local state; Vercel Functions support is unproven. First build task: spike on a protected preview. Fallbacks in order: Vercel Sandbox per review, then a Messages API tool loop behind the same engine interface. No extra publicly reachable host.

## ADR-011 GitHub access: fine-grained PAT + private sandbox repo, no webhook in v1 (2026-11-27)

Posting reviews targets only allowlisted private sandbox repos, always as `COMMENT` reviews, via app code (never an agent tool). A webhook would need a Protection Bypass secret that opens the whole project, so it stays nice-to-have pending explicit owner approval. The PAT (GITHUB_TOKEN) may be a human prerequisite.

## ADR-012 Custom Vitest eval runner, deterministic matching (2026-11-27)

24 seeded PRs / 30 labelled findings. Match = same path, line within 3, accepted category. 8-case smoke per PR; full Haiku suite on agent/prompt/tool changes; 3-trial published numbers on demand. CI gate tolerates a 0.08 F1 drop with one re-run. Chosen over promptfoo for control over matching and cost.

## ADR-013 Model prices and SDK option names unverified (2026-11-27)

Cost targets assume ~$1/$5 (Haiku 5.5) and ~$3/$15 (Sonnet 5.5) per MTok; re-baseline after the first eval run. Also verify: MCP SDK 1.32 Zod 4 peer, Agent SDK 0.3.x options for disabling built-in tools and capping budget.
