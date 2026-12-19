import { expect, scan, test } from "./fixtures";

// Review and System pages at a glance: R by period on Trades, one tile per app on Operations, checks as a meter on Host.
test.describe("review and system pages at a glance", () => {
  test("Trades: R by period, each with its count, wins and losses in words", async ({ page }) => {
    await page.goto("/trades");
    const periods = page.getByTestId("periods");
    await expect(periods).toBeVisible();
    // The seeded desk closes five trades in the last five days: +0.4, +2.1, +0.6, -1, +1.2.
    for (const d of [7, 30, 90]) {
      const p = page.getByTestId(`period-${d}`);
      await expect(p).toContainText(`Last ${d} days`);
      await expect(p).toContainText("3.30R");
      await expect(p).toContainText("5 trades since");
      await expect(p).toContainText("4 won, 1 lost");
    }
    expect(await scan(page)).toEqual([]);
  });

  test("Trades: a failed read draws no period tiles from a guess", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/trades");
    await expect(page.getByRole("heading", { name: "Trades" })).toBeVisible();
    await expect(page.getByTestId("periods")).toHaveCount(0);
  });

  test("Operations: one tile per app, its state in word and icon first", async ({ page }) => {
    await page.goto("/operations");
    const api = page.getByTestId("app-api");
    await expect(api).toBeVisible();
    await expect(api).toContainText("api");
    await expect(api).toContainText("OK");
    await expect(api).toContainText("contracts");
    await expect(page.getByTestId("app-execution")).toContainText("Last heard");
    expect(await scan(page)).toEqual([]);
  });

  test("Host: each service's checks as a figure and meter; one not sent is not counted as OK", async ({ page }) => {
    await page.goto("/host");
    const md = page.getByTestId("checks-market-data").getByRole("meter", { name: "Checks that read OK" });
    await expect(md).toHaveAttribute("aria-valuetext", /^\d of 7 checks read OK$/);
    const ex = page.getByTestId("checks-execution").getByRole("meter", { name: "Checks that read OK" });
    await expect(ex).toHaveAttribute("aria-valuetext", /^\d of 6 checks read OK$/);
    const notSent = await page.locator('[data-testid^="check-execution-"]').filter({ hasText: "Not reported" }).count();
    if (notSent > 0) await expect(page.getByTestId("checks-execution")).toContainText(`${notSent} not reported, so not known to be OK.`);
    expect(await scan(page)).toEqual([]);
  });
});
