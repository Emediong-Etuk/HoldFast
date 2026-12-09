import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end against the full local stack (anvil + AevumSim + keeper + `next start`), no network.
 * Build first: pnpm build. Run: pnpm test:e2e. Set E2E_BASE_URL to test a deployed site instead
 * (read-only specs only; the purchase flow needs the local drip).
 */
const port = Number(process.env.E2E_PORT ?? 3100);
const external = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["json", { outputFile: "../evidence/e2e-results.json" }]],
  use: { baseURL: external ?? `http://localhost:${port}`, trace: "off", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1360, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: external
    ? undefined
    : {
        command: `cd .. && E2E=1 LOCAL_PORT=${port} SIM_VERIFY_MS=15000 exec node_modules/.bin/tsx scripts/local-stack.ts --prod`,
        url: `http://localhost:${port}/api/health`,
        timeout: 180_000,
        reuseExistingServer: !process.env.CI,
        stdout: "ignore",
        stderr: "pipe",
      },
});
