// Zero-config demo: `pnpm demo` (or `node scripts/demo.mjs`). Needs Docker and Node only:
// no API keys, no .env file. Starts Postgres, migrates, seeds, builds and serves the app
// on a production build with REVIEW_ENGINE=replay and the fixture GitHub adapter.
import { spawn, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dbPort = process.env.PRC_DB_PORT ?? "5432";
const port = process.env.DEMO_PORT ?? "3000";
const dbUrl = `postgres://prc:prc@localhost:${dbPort}/prc`;
const env = {
  ...process.env,
  PRC_DB_PORT: dbPort,
  DATABASE_URL: dbUrl,
  DATABASE_URL_TEST: `postgres://prc:prc@localhost:${dbPort}/postgres`,
  REVIEW_ENGINE: "replay",
  GITHUB_ADAPTER: "fixture",
  GITHUB_POST_ALLOWLIST: "",
  OTEL_CONSOLE_EXPORTER: "0",
  ANTHROPIC_API_KEY_DEMO: "",
};

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12))
  fail(`Node 22.12+ is required (found ${process.versions.node}).`);

const hasPnpm = spawnSync("pnpm", ["--version"], { stdio: "ignore" }).status === 0;
const pnpm = hasPnpm ? ["pnpm"] : ["corepack", "pnpm"];

function fail(msg) {
  console.error(`demo: ${msg}`);
  process.exit(1);
}
function run(label, cmd, args) {
  console.log(`\n==> ${label}`);
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: "inherit" });
  if (r.status !== 0) fail(`step failed: ${label}`);
}

if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0)
  fail("Docker is not running (start Docker Desktop or the Docker daemon).");

run("Install dependencies", ...cmdOf(["install", "--frozen-lockfile"]));
run("Start Postgres (Docker Compose)", "docker", ["compose", "up", "-d", "--wait"]);
run("Migrate", ...cmdOf(["--filter", "@prc/web", "db:migrate"]));
run("Seed labelled demo data", ...cmdOf(["--filter", "@prc/web", "db:seed"]));
run("Production build", ...cmdOf(["--filter", "@prc/web", "build"]));

console.log(`\n==> Serving http://localhost:${port} (replay engine, seeded data). Ctrl+C to stop.`);
console.log("    Stop the database later with: docker compose down");
const server = spawn(pnpm[0], [...pnpm.slice(1), "--filter", "@prc/web", "start", "--port", port], {
  cwd: root,
  env,
  stdio: "inherit",
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.kill(sig));
server.on("exit", (code) => process.exit(code ?? 0));

function cmdOf(args) {
  return [pnpm[0], [...pnpm.slice(1), ...args]];
}
