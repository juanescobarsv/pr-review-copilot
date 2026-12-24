// Captures docs/demo.gif (<= 10 s, <= 3 MB), docs/screenshots/demo-fallback.png and the 60-second
// docs/walkthrough.webm from a RUNNING production build in replay mode (`pnpm demo`).
// Usage: DEMO_URL=http://localhost:3000 pnpm demo:media   (needs the Playwright chromium: `pnpm exec playwright install chromium`)
// Pure JavaScript encoding (gifenc + pngjs, pinned devDependencies): no ffmpeg or system installs.
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import gifenc from "gifenc";

const { GIFEncoder, applyPalette, quantize } = gifenc;
import { PNG } from "pngjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.DEMO_URL ?? "http://localhost:3000";
const only = process.argv[2]; // "gif" | "video" | undefined (both)
const VIEW = { width: 1280, height: 800 };
const GIF_W = 800;

const browser = await chromium.launch();

async function walk(page, step) {
  await page.goto(`${base}/`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  await step("dashboard", "Dashboard with labelled seed data: budget, models, runs", 2);
  await page.goto(`${base}/playground`);
  await page.getByRole("button", { name: "Run review" }).waitFor();
  await step("playground", "Playground with the synthetic coupon sample selected", 2);
  await page.getByRole("button", { name: "Run review" }).click();
  await page.getByTestId("recorded-label").waitFor({ timeout: 20_000 });
  await step("trace", "Tool-call trace of the finished review", 5);
  const critical = page.locator('article[data-severity="critical"]').first();
  await critical.scrollIntoViewIfNeeded();
  await step("findings", "Critical finding at src/coupons/repository.ts:9 and the risk score", 8);
  await page.getByTestId("run-link").click();
  await page.waitForURL(/\/runs\//);
  await page.getByRole("heading", { level: 1 }).waitFor();
  await step("run-detail", "Run detail: the persisted run with cost, latency and tokens", 5);
  await page.goto(`${base}/evals`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  await step("evals", "Evals: measured baselines against targets", 5);
}

function toRgba(buf, outW) {
  const src = PNG.sync.read(buf);
  const outH = Math.round((src.height * outW) / src.width);
  const out = new Uint8Array(outW * outH * 4);
  const sx = src.width / outW;
  const sy = src.height / outH;
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      // box average over the source block
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let yy = Math.floor(y * sy); yy < Math.min(src.height, Math.ceil((y + 1) * sy)); yy++)
        for (let xx = Math.floor(x * sx); xx < Math.min(src.width, Math.ceil((x + 1) * sx)); xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
          n++;
        }
      const o = (y * outW + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: outW, height: outH };
}

if (only !== "video") {
  const ctx = await browser.newContext({ viewport: VIEW, colorScheme: "dark" });
  const page = await ctx.newPage();
  const frames = [];
  // GIF hold times in seconds sum to 9.0 s; the second argument to step() is the walkthrough hold.
  const hold = {
    dashboard: 1.2,
    playground: 1.2,
    trace: 2.0,
    findings: 2.2,
    "run-detail": 1.2,
    evals: 1.2,
  };
  await walk(page, async (name) => {
    await page.waitForTimeout(500);
    frames.push({ name, png: await page.screenshot(), delay: Math.round(hold[name] * 1000) });
  });
  const gif = GIFEncoder();
  for (const f of frames) {
    const { data, width, height } = toRgba(f.png, GIF_W);
    const palette = quantize(data, 256);
    gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay: f.delay });
  }
  gif.finish();
  const out = Buffer.from(gif.bytes());
  const total = frames.reduce((s, f) => s + f.delay, 0) / 1000;
  writeFileSync(join(root, "docs/demo.gif"), out);
  writeFileSync(
    join(root, "docs/screenshots/demo-fallback.png"),
    frames.find((f) => f.name === "findings").png,
  );
  console.log(
    `demo.gif: ${(out.length / 1024).toFixed(0)} KB, ${total.toFixed(1)} s, ${frames.length} frames`,
  );
  if (out.length > 3 * 1024 * 1024 || total > 10) throw new Error("demo.gif exceeds 3 MB or 10 s");
  await ctx.close();
}

if (only !== "gif") {
  const tmp = join(root, "docs/.walkthrough-tmp");
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const ctx = await browser.newContext({
    viewport: VIEW,
    colorScheme: "dark",
    recordVideo: { dir: tmp, size: { width: 1280, height: 800 } },
  });
  const page = await ctx.newPage();
  const started = Date.now();
  // Holds follow docs/demo-script.md: the six storyboard holds add up to about 60 s.
  const holds = { dashboard: 9, playground: 8, trace: 12, findings: 14, "run-detail": 9, evals: 8 };
  await walk(page, async (name) => {
    if (name === "findings") await page.mouse.wheel(0, 300);
    await page.waitForTimeout(holds[name] * 1000);
  });
  await ctx.close();
  const vid = readdirSync(tmp).find((f) => f.endsWith(".webm"));
  renameSync(join(tmp, vid), join(root, "docs/walkthrough.webm"));
  rmSync(tmp, { recursive: true, force: true });
  const size = statSync(join(root, "docs/walkthrough.webm")).size;
  console.log(
    `walkthrough.webm: ${(size / 1048576).toFixed(2)} MB, ${((Date.now() - started) / 1000).toFixed(0)} s`,
  );
  if (size > 10 * 1048576) throw new Error("walkthrough.webm exceeds 10 MB");
}
await browser.close();
