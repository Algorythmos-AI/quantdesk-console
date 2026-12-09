import { expect, PAGES, scan, test } from "./fixtures";

// #710 phone-width accessibility on every page: axe's WCAG 2.1 A and AA rules, nothing waived, in both colour schemes.
for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });
    for (const path of PAGES) {
      test(`${path} passes the #710 accessibility scan on a phone in ${scheme}`, async ({ page, isMobile }) => {
        test.skip(!isMobile, "phone project only");
        await page.goto(path);
        await expect(page.locator("h1")).toBeVisible();
        expect(await scan(page)).toEqual([]);
      });
    }
  });
}

for (const path of PAGES) {
  test(`${path} answers, has one heading and does not scroll sideways`, async ({ page }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.locator("h1")).toHaveCount(1);
    // Every page says at its top whether trading is armed and whether a kill is on, and how old that answer is.
    const banner = page.getByTestId("desk-banner");
    await expect(banner).toHaveAttribute("data-state", "armed");
    await expect(banner).toContainText(/read (just now|\d+ s ago)/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("the container health check answers without Access and without the api", async ({ playwright, baseURL }) => {
  const bare = await playwright.request.newContext({ baseURL, extraHTTPHeaders: {} });
  expect((await bare.get("/api/livez")).status()).toBe(200);
  const other = await bare.get("/live");
  expect(other.status()).toBe(401); // not through Access
  await bare.dispose();
});

test("the browser never receives the console's key or a signature", async ({ page }) => {
  await page.goto("/live");
  const html = await page.content();
  expect(html).not.toMatch(/x-qd-signature|qd_console_key|sha256=/);
});
