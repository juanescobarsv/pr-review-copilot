# Publishing the public demo (owner steps)

Nothing here has been run for you. The code never touches Neon, Vercel or GitHub settings. Order matters: database first, then env, then deploy, then flip protection.

## 1. Migrate (adds `demo_rate_limit`)

Run with the owner connection string (never committed):

```sh
DATABASE_URL='<owner-url>' pnpm --filter @prc/web db:migrate
```

## 2. Create two Postgres roles (Neon SQL editor, as the owner)

Use generated passwords. Replace `neondb` if the database is named differently.

```sql
-- Read-only role for the app. Every session it opens is read-only.
CREATE ROLE prc_demo_ro LOGIN PASSWORD '<generated-1>';
GRANT CONNECT ON DATABASE neondb TO prc_demo_ro;
GRANT USAGE ON SCHEMA public TO prc_demo_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO prc_demo_ro;
ALTER ROLE prc_demo_ro SET default_transaction_read_only = on;

-- Counter role for the per-client limit. It can touch one table and nothing else.
CREATE ROLE prc_demo_rl LOGIN PASSWORD '<generated-2>';
GRANT CONNECT ON DATABASE neondb TO prc_demo_rl;
GRANT USAGE ON SCHEMA public TO prc_demo_rl;
GRANT SELECT, INSERT, UPDATE, DELETE ON demo_rate_limit TO prc_demo_rl;
```

Check by logging in as each role (`SET ROLE` does not apply role settings and can give a false pass):

```sh
psql '<ro-url>' -c 'SHOW default_transaction_read_only' -c 'CREATE TABLE _probe (a int)'
# expect: on, then "cannot execute CREATE TABLE in a read-only transaction"
psql '<rl-url>' -c 'SELECT count(*) FROM demo_rate_limit' -c 'SELECT count(*) FROM review_runs'
# expect: the first works, the second is "permission denied"
```

Tables created later need a new `GRANT SELECT` for `prc_demo_ro`.

## 3. Vercel environment (Production only)

If a variable already exists, run `vercel env rm <NAME> production` first.

```sh
vercel env add PUBLIC_DEMO production                   # value: 1
vercel env add DATABASE_URL production                  # pooled URL for prc_demo_ro
vercel env add DEMO_RATELIMIT_DATABASE_URL production   # pooled URL for prc_demo_rl
```

Remove or leave unset in Production: `ANTHROPIC_API_KEY_DEMO`, `GITHUB_TOKEN`, `GITHUB_POST_ALLOWLIST`, `OTEL_EXPORTER_OTLP_ENDPOINT`. A public deployment should hold no provider or GitHub credential at all. Without `DEMO_RATELIMIT_DATABASE_URL` the limit is per serverless instance only.

## 4. Deploy, then verify before flipping protection

Deploy as usual. Against the deployment URL (use a protection bypass token while protection is still on):

```sh
curl -s -X POST "$URL/api/runs/11111111-1111-4111-8111-111111111111/post" -H 'content-type: application/json' -d '{}'
# expect HTTP 403 {"error":"demo_read_only"}
curl -s -X POST "$URL/api/runs" -H 'content-type: application/json' -d '{"prUrl":"https://github.com/octocat/hello-world/pull/1"}'
# expect HTTP 422 and the "replays recorded examples only" message
```

Open `/playground`, run the sample, and check the banner shows on every page.

## 5. Flip

Only after step 4 passes: change Deployment Protection in the Vercel dashboard. This repo's CLAUDE.md says protection stays ON; going public is your decision. The repository stays private.

## Known limits

- The client key comes from `x-real-ip` or `x-forwarded-for`. Vercel sets both; elsewhere a client could spoof them.
- The in-code read-only session option applies to plain Postgres URLs only. On Neon, the role setting above is the lock.
- The one recorded sample names its sandbox repository `juanescobarsv/prc-sandbox` (a GitHub handle). Rename the fixture owner first if that is not acceptable.
