import { expect, test } from "./fixtures";

test.describe("purchase flow", () => {
  test("burner → drip → gasless pay → instant delivery at Paid → Settled only after verified", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/try");
    await page.getByRole("button", { name: /Create a demo wallet/ }).click();
    await page.getByRole("button", { name: /demo tUSD8/ }).click();
    const pay = page.getByRole("button", { name: /Sign & pay 0\.01/ });
    await expect(pay).toBeEnabled({ timeout: 30_000 });
    await pay.click();
    await expect(page.getByText("Payment sent")).toBeVisible();

    // Paid lights up amber; Settled must not be reached before Verified.
    await expect(page.locator('[data-stage="PAID"][data-reached="true"]')).toBeVisible({ timeout: 30_000 });
    expect(await page.locator('[data-stage="SETTLED"][data-reached="true"]').count()).toBe(0);

    // Policy: 0.01 ≤ instant limit → delivered at Paid.
    await page.getByRole("button", { name: /Collect my purchase/ }).click();
    await expect(page.getByText(/instant tier/)).toBeVisible();

    await expect(page.locator('[data-stage="VERIFIED"][data-reached="true"]')).toBeVisible({ timeout: 120_000 });
    await expect(page.locator('[data-stage="SETTLED"][data-reached="true"]')).toBeVisible({ timeout: 60_000 });

    // The receipt carries the settle transaction.
    const href = await page.getByRole("link", { name: /Open the receipt/ }).getAttribute("href");
    await page.goto(href!);
    await expect(page.getByText("Settled", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/settle tx 0x/)).toBeVisible({ timeout: 30_000 });
    expect(errors).toEqual([]);
  });

  test("a large order is held until Settled", async ({ page }) => {
    await page.goto("/try");
    await page.getByRole("button", { name: /Pro dataset/ }).click();
    await page.getByRole("button", { name: /Create a demo wallet/ }).click();
    await page.getByRole("button", { name: /demo tUSD8/ }).click();
    const pay = page.getByRole("button", { name: /Sign & pay 0\.50/ });
    await expect(pay).toBeEnabled({ timeout: 30_000 });
    await pay.click();
    await expect(page.locator('[data-stage="PAID"][data-reached="true"]')).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: /Collect my purchase/ }).click();
    await expect(page.getByText(/Held until/)).toBeVisible();
    await expect(page.locator('[data-stage="SETTLED"][data-reached="true"]')).toBeVisible({ timeout: 150_000 });
    await page.getByRole("button", { name: /Check again/ }).click();
    await expect(page.getByText(/after validators verified the batch/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Download CSV/ })).toBeVisible();
  });
});

test("agent pays three calls over 402 and spends within budget", async ({ page }) => {
  await page.goto("/agents");
  await page.getByRole("button", { name: /3 × pulse/ }).click();
  await expect(page.getByText(/spent 0\.03 tUSD8/)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/200 OK at/).first()).toBeVisible();
});

test("payment link: tampered memo is refused before signing", async ({ page, request }) => {
  const r = await request.post("/api/demo/quote", { data: { product: "pulse" } });
  const { link } = await r.json();
  const q = link.split("#q=")[1];
  const json = JSON.parse(Buffer.from(q.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
  json.memo.item = "something else";
  const bad = Buffer.from(JSON.stringify(json)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await page.goto(`/pay#q=${bad}`);
  await expect(page.getByText(/altered after the merchant signed/)).toBeVisible();
});
