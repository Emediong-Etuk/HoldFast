/**
 * Films the technical walkthrough's shots at 1920×1080: the generated code, terminal and report pages
 * (scripts/video/make-pages.py), the live site's /docs and /proof, and a payment on Aevum's explorer.
 *
 *   pnpm exec tsx scripts/video/record-tech.ts [--url https://<host>] [--tx 0x…] [--shots docs,pay,…]
 *
 * Output: recordings/tech/<shot>.webm.
 */
import { mkdirSync, renameSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";

const arg = (name: string, def?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1]!.startsWith("--") ? process.argv[i + 1]! : def;
};
const BASE = (arg("url", "https://holdfast-bny6.onrender.com") ?? "").replace(/\/$/, "");
const TX = arg("tx", "0x4ae641f1a504e6f8e44be3638e12cf4d77f01fb94ff5f67626d4ae3dd9733ba9");
const EXPLORER = "https://explorer-test.qday.info";
const ROOT = resolve(import.meta.dirname, "..", "..");
const OUT = join(ROOT, "recordings", "tech");
const PAGES = join(OUT, "pages");
const SIZE = { width: 1920, height: 1080 };
const file = (n: string) => pathToFileURL(join(PAGES, `${n}.html`)).href;

const pause = (p: Page, ms: number) => p.waitForTimeout(ms);
async function glideTo(p: Page, selector: string, ms = 1800, offset = 120) {
  // A string, not a function: tsx adds a __name helper to functions that the page does not have.
  await p.evaluate(`new Promise((done) => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const from = window.scrollY, t0 = performance.now(), d = ${ms};
    const y = el ? el.getBoundingClientRect().top + window.scrollY - ${offset} : from;
    const step = (t) => { const k = Math.min(1, (t - t0) / d);
      window.scrollTo(0, from + (y - from) * (1 - Math.cos(k * Math.PI)) / 2);
      if (k < 1) requestAnimationFrame(step); else done(); };
    requestAnimationFrame(step);
  })`);
}
async function glideText(p: Page, text: string, ms = 1800, offset = 140) {
  await p.evaluate(`(() => { const t = ${JSON.stringify(text)};
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) if (w.currentNode.textContent.includes(t)) { w.currentNode.parentElement.setAttribute("data-glide", "1"); break; }
  })()`);
  await glideTo(p, "[data-glide]", ms, offset);
}

/** Site and explorer shots are filmed at 1280×720 and scaled up, so their text is readable in the video. */
const ZOOMED = new Set(["docs", "explorer", "limits"]);

const SHOTS: Record<string, (p: Page) => Promise<void>> = {
  async docs(p) {
    await p.goto(`${BASE}/docs`, { waitUntil: "networkidle" });
    await pause(p, 1200);
    await glideText(p, "One contract, one finality library", 2200, 160);
    await pause(p, 17000);
  },
  async pay(p) {
    await p.goto(file("pay"));
    await pause(p, 10000);
    await glideTo(p, "#nonce", 1800, 80);
    await pause(p, 9000);
  },
  async settle(p) {
    await p.goto(file("settle"));
    await pause(p, 12000);
    await glideTo(p, "#delay", 1500, 300);
    await pause(p, 4500);
  },
  async finality(p) {
    await p.goto(file("finality"));
    await pause(p, 5000);
    await glideTo(p, "#code", 1600, 80);
    await pause(p, 8000);
  },
  async chaos(p) {
    await p.goto(file("chaos"));
    await pause(p, 15000);
  },
  async explorer(p) {
    await p.goto(`${EXPLORER}/tx/${TX}`, { waitUntil: "networkidle", timeout: 60000 }).catch(() => null);
    await pause(p, 4000);
    await glideTo(p, "body", 10, 0);
    await p.mouse.wheel(0, 300);
    await pause(p, 9000);
  },
  async verify(p) {
    await p.goto(file("verify"));
    await pause(p, 18000);
  },
  async tests(p) {
    await p.goto(file("tests"));
    await pause(p, 7000);
    await glideText(p, "Coverage of", 2500, 200);
    await pause(p, 5000);
    await glideText(p, "Static analysis", 1500, 200);
    await pause(p, 5000);
  },
  async limits(p) {
    await p.goto(`${BASE}/proof`, { waitUntil: "networkidle" });
    await pause(p, 1200);
    await glideText(p, "The contract cannot see finality", 2200, 360);
    await pause(p, 15000);
  },
};

async function record(browser: Browser, name: string, shot: (p: Page) => Promise<void>) {
  const dir = join(OUT, ".raw", name);
  mkdirSync(dir, { recursive: true });
  const viewport = ZOOMED.has(name) ? { width: 1280, height: 720 } : SIZE;
  const ctx = await browser.newContext({ viewport, recordVideo: { dir, size: viewport }, colorScheme: "dark" });
  const page = await ctx.newPage();
  const t0 = Date.now();
  try {
    await shot(page);
  } finally {
    const video = page.video();
    await ctx.close();
    const src = video ? await video.path() : null;
    if (src && existsSync(src)) renameSync(src, join(OUT, `${name}.webm`));
  }
  console.log(`✓ ${name}  ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

async function main() {
  const wanted = (arg("shots") ?? Object.keys(SHOTS).join(",")).split(",").map((s) => s.trim()).filter(Boolean);
  mkdirSync(OUT, { recursive: true });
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
