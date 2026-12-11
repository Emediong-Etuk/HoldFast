import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

const PAGES = ["/", "/try", "/monitor", "/agents", "/merchant", "/proof", "/docs"];

for (const path of PAGES) {
  test(`${path} renders, has no serious accessibility violations, no console errors @mobile`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await page.waitForLoadState("networkidle");
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    const serious = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("security headers and CSP nonce", async ({ request }) => {
  const r = await request.get("/");
  const h = r.headers();
  expect(h["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-powered-by"]).toBeUndefined();
});

test("public config never leaks a key", async ({ page }) => {
  await page.goto("/");
  const html = await page.content();
  expect(html).not.toMatch(/PRIVATE_KEY/);
  // anvil key #1 (the local demo merchant) must never reach the browser
  expect(html.toLowerCase()).not.toContain("59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
});

test("API: 402 shape, health, receipt 404 for malformed ids", async ({ request, page }) => {
  const r = await request.get("/api/agent/data/pulse");
  expect(r.status()).toBe(402);
  const b = await r.json();
  expect(b.accepts[0].scheme).toBe("holdfast-exact");
  const h = await request.get("/api/health");
  expect((await h.json()).ok).toBe(true);
  const nf = await page.goto("/receipt/0x123/0x456");
  expect(nf?.status()).toBe(404);
});

test("guided tour walks across pages", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /guided tour/ }).click();
  await expect(page.locator(".driver-popover-title")).toHaveText("Paid ≠ Settled");
  await page.getByRole("button", { name: /Next/ }).click();
  await page.getByRole("button", { name: /Next/ }).click();
  await expect(page).toHaveURL(/\/try$/);
  await expect(page.locator(".driver-popover-title")).toHaveText("A real store");
});

test("both videos play from the site: pitch on / and both on /proof", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('video source[src="/videos/pitch.mp4"]')).toHaveCount(1);
  await expect(page.getByText("Video coming soon")).toHaveCount(0);
  await page.goto("/proof");
  await expect(page.locator("video")).toHaveCount(2);
  await expect(page.locator('video source[src="/videos/tech.mp4"]')).toHaveCount(1);
});

test("merchant console: three sourced balances, and no 4xx call without a session", async ({ page }) => {
  const failed: string[] = [];
  page.on("response", (r) => {
    if (r.url().includes("/api/") && r.status() >= 400) failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  await page.goto("/merchant");
  await expect(page.getByText("Settled to you")).toBeVisible();
  await expect(page.getByText("Paid · in flight")).toBeVisible();
  await expect(page.getByText("In your wallet")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(failed).toEqual([]);
});
