/**
 * Records clean 1920×1080 footage of every demo shot by driving the live site with Playwright.
 *
 *   pnpm record:demo [--url https://<host>] [--shots hero,try-small,...] [--out recordings]
 *                    [--settled-receipt /receipt/<merchant>/<orderId>]   (a receipt already at Settled)
 *
 * Each shot is its own browser context with recordVideo, so each clip starts on a clean page.
 * Output: <out>/<shot>.webm. Join, caption and check length with the ffmpeg recipe in docs/VIDEO_SCRIPTS.md.
 * Burner keys are made in the recorded browser's sessionStorage, as for any visitor; nothing here holds a key.
 */
import { mkdirSync, renameSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";

const arg = (name: string, def?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1]!.startsWith("--") ? process.argv[i + 1]! : def;
};
const BASE = (arg("url", process.env.HOLDFAST_URL ?? "http://localhost:3000") ?? "").replace(/\/$/, "");
const OUT = resolve(arg("out", "recordings")!);
const SETTLED = arg("settled-receipt");
const SIZE = { width: 1920, height: 1080 };

const pause = (p: Page, ms: number) => p.waitForTimeout(ms);
/** Smooth scroll so footage is watchable. */
async function glide(p: Page, toY: number, ms = 1800) {
  // A string, not a function: tsx adds a __name helper to functions that the page does not have.
  await p.evaluate(`new Promise((done) => {
    const from = window.scrollY, t0 = performance.now(), y = ${toY}, d = ${ms};
    const step = (t) => {
      const k = Math.min(1, (t - t0) / d);
      window.scrollTo(0, from + (y - from) * (1 - Math.cos(k * Math.PI)) / 2);
      if (k < 1) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  })`);
}

type Shot = (p: Page) => Promise<void>;

/** Buys an item on /try with a fresh burner and returns the receipt path. */
async function buy(p: Page, item: RegExp | null, price: RegExp): Promise<string | null> {
  await p.goto(`${BASE}/try`);
  await pause(p, 1500);
  if (item) await p.getByRole("button", { name: item }).click();
  await p.getByRole("button", { name: /Create a demo wallet/ }).click();
  await pause(p, 800);
  await p.getByRole("button", { name: /demo tUSD8/ }).click();
  const pay = p.getByRole("button", { name: price });
  await pay.waitFor({ state: "visible", timeout: 120_000 });
  await pay.click({ timeout: 120_000 });
  await pause(p, 2500);
  await p.getByRole("button", { name: /Collect my purchase/ }).click({ timeout: 120_000 });
  await pause(p, 4000);
  return p.getByRole("link", { name: /Open the receipt/ }).getAttribute("href").catch(() => null);
}

const SHOTS: Record<string, Shot> = {
  async hero(p) {
    await p.goto(`${BASE}/`);
    await pause(p, 5000); // live head / verified / lag numbers and the soft-zone band
    await glide(p, 900);
    await pause(p, 3000);
    await glide(p, 1900);
    await pause(p, 3000);
  },
  async "try-small"(p) {
    const r = await buy(p, null, /Sign & pay 0\.01/);
    await pause(p, 3000);
    if (r) {
      await p.goto(`${BASE}${r}`);
      await pause(p, 6000);
    }
  },
  async "try-large"(p) {
    await buy(p, /Pro dataset/, /Sign & pay 0\.50/);
    await pause(p, 6000); // held: "delivered at Settled", with the stage and ETA
  },
  async ladder(p) {
    // A receipt that has reached Settled shows the whole ladder; otherwise a fresh one shows the climb.
    if (SETTLED) await p.goto(`${BASE}${SETTLED}`);
    else {
      const r = await buy(p, null, /Sign & pay 0\.01/);
      if (r) await p.goto(`${BASE}${r}`);
    }
    // Hold on the receipt until it shows Settled (up to 2 min; on testnet that can take hours, so it stops waiting).
    await p.getByText("SETTLED", { exact: true }).first().waitFor({ timeout: 120_000 }).catch(() => null);
    await pause(p, 4000);
  },
  async monitor(p) {
    await p.goto(`${BASE}/monitor`);
    await pause(p, 4000);
    const proof = await (await p.request.get(`${BASE}/api/proof`)).json().catch(() => null) as { payments?: Array<{ paidTx?: string }> } | null;
    const tx = proof?.payments?.find((x) => x.paidTx)?.paidTx;
    if (tx) {
      await p.locator("#txh").scrollIntoViewIfNeeded();
      await p.locator("#txh").pressSequentially(tx, { delay: 8 });
      await p.getByRole("button", { name: /Check/ }).click();
      await pause(p, 7000);
    }
  },
  async merchant(p) {
    await p.goto(`${BASE}/merchant`);
    await pause(p, 4000);
    await glide(p, 800);
    await pause(p, 4000);
  },
  async agents(p) {
    await p.goto(`${BASE}/agents`);
    await pause(p, 2500);
    await p.getByRole("button", { name: /3 × pulse/ }).click();
    await pause(p, 45_000); // three paid calls through the 402 rail, 13 s apart
  },
  async proof(p) {
    await p.goto(`${BASE}/proof`);
    await pause(p, 4000);
    await glide(p, 900);
    await pause(p, 4000);
    await glide(p, 1900);
    await pause(p, 4000);
  },
  async docs(p) {
    await p.goto(`${BASE}/docs`);
    await pause(p, 6000); // architecture diagram
  },
  async tour(p) {
    await p.goto(`${BASE}/`);
    await pause(p, 1500);
    await p.getByRole("button", { name: /guided tour/ }).click();
    for (let i = 0; i < 9; i++) {
      await pause(p, 3500);
      const next = p.getByRole("button", { name: /Next/ });
      if (!(await next.isVisible().catch(() => false))) break;
      await next.click();
    }
    await pause(p, 3000);
  },
};

async function record(browser: Browser, name: string, shot: Shot) {
  const dir = join(OUT, ".raw", name);
  mkdirSync(dir, { recursive: true });
  const ctx = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, colorScheme: "dark", recordVideo: { dir, size: SIZE } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  try {
    await shot(page);
    console.log(`✓ ${name}  ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  } catch (e) {
    console.log(`✗ ${name}  ${(e as Error).message.split("\n")[0]}`);
  } finally {
    const v = page.video();
    await ctx.close();
    const src = v ? await v.path() : null;
    if (src && existsSync(src)) renameSync(src, join(OUT, `${name}.webm`));
  }
}

async function main() {
  const wanted = (arg("shots") ?? Object.keys(SHOTS).join(",")).split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = wanted.filter((s) => !SHOTS[s]);
  if (unknown.length) throw new Error(`unknown shots: ${unknown.join(", ")}; known: ${Object.keys(SHOTS).join(", ")}`);
  mkdirSync(OUT, { recursive: true });
  console.log(`recording ${wanted.length} shots from ${BASE} → ${OUT}`);
  // Behind an outbound proxy (HTTPS_PROXY set), the browser must use it too; elsewhere this is a no-op.
  const proxy = process.env.HTTPS_PROXY ?? process.env.https_proxy;
  const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: process.env.NO_PROXY ?? process.env.no_proxy } } : {});
  try {
    for (const s of wanted) await record(browser, s, SHOTS[s]!);
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
