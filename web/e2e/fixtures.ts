import { test as base, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";

/**
 * Every test is its own visitor: same-origin API calls carry a unique client IP, which the local stack
 * trusts only in E2E mode (TRUSTED_IP_HEADER). Rate limits are per visitor, as in production.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const ip = `10.${randomBytes(1)[0]}.${randomBytes(1)[0]}.${randomBytes(1)[0]}`;
    await page.route("**/api/**", (route) => route.continue({ headers: { ...route.request().headers(), "x-e2e-client-ip": ip } }));
    await use(page);
  },
  request: async ({ playwright, baseURL }, use) => {
    const ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-e2e-client-ip": `10.9.${randomBytes(1)[0]}.${randomBytes(1)[0]}` } });
    await use(ctx);
    await ctx.dispose();
  },
});
export { expect };
