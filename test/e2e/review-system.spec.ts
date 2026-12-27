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

  test("Scorecard: with enough trades, a verdict that never says proven, and every figure with its count", async ({ page, scenario }) => {
    await scenario("scorecard");
    await page.goto("/trades");
    const card = page.getByTestId("score-options_clone");
    await expect(card.getByTestId("score-verdict")).toHaveText("Making money so far, not proven");
    await expect(card.getByTestId("score-total")).toHaveText("Made US$46.00");
    await expect(card.getByTestId("score-because")).toHaveText("Without its best trade it would still be: Made US$25.00.");
    await expect(card.getByTestId("score-evidence").getByRole("meter")).toHaveAttribute("aria-valuetext", /^32 trades\. Judging can start at 30/);
    await expect(card.getByTestId("score-figures")).toContainText("12 of 32");
    await expect(card.getByTestId("score-setups").getByRole("listitem")).toHaveText([/^Invented \(16 trades\)Made US\$82\.00Average trade: Made US\$5\.13\. Too few to judge\.$/, /^Made up \(12 trades\)Lost US\$6\.00/, /^Not known \(4 trades\)Lost US\$30\.00/]);
    await expect(card.getByTestId("score-endings").getByRole("listitem")).toHaveText([/^The stop order sold it \(16 trades\)Lost/, /^The bot sold it, in its words: exit invented \(12 trades\)Made/, /^Not known \(4 trades\)Lost/]);
    await expect(card.getByTestId("score-costs")).toContainText("US$1.00 over it");
    await expect(card.getByTestId("score-costs")).toContainText("known for 28 of 32 trades");
    await expect(page.getByTestId("trade-counts")).toContainText("buys withdrawn or run out with nothing bought: 3");
    await expect(card.getByTestId("usd-curve")).toBeVisible();
    expect(await card.getByTestId("usd-curve").evaluate((n) => n.outerHTML)).not.toMatch(/\bSPY\b/);
    expect(await scan(page)).toEqual([]);
  });

  test("Scorecard: too few trades is too early, and a list that may not be whole is not judged", async ({ page, scenario }) => {
    await scenario("trades_priced");
    await page.goto("/trades");
    await expect(page.getByTestId("score-verdict").first()).toHaveText("Too early to judge");
    await scenario("default");
    await page.goto("/trades");
    await expect(page.getByTestId("score-verdict").first()).toHaveText("Not known");
    await expect(page.getByTestId("score-because").first()).toContainText("a loss may be missing");
    await expect(page.getByTestId("score-total").first()).toHaveText("Not known");
    // The seeded api is one that does not send the newer fields.
    await expect(page.getByTestId("score-endings").first()).toContainText("Not known");
    await expect(page.getByTestId("score-setups").first()).toContainText("Not known");
    await expect(page.getByTestId("score-costs").first()).toContainText("Not known");
    await expect(page.getByTestId("trade-counts")).toContainText("buys withdrawn or run out with nothing bought: not known");
  });

  test("Trades: a failed read draws no period tiles from a guess", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/trades");
    await expect(page.getByRole("heading", { name: "Scorecard" })).toBeVisible();
    await expect(page.getByTestId("periods")).toHaveCount(0);
    await expect(page.getByTestId("score-verdict")).toHaveCount(0);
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
    await expect(md).toHaveAttribute("aria-valuetext", /^\d of 9 checks read OK$/);
    const ex = page.getByTestId("checks-execution").getByRole("meter", { name: "Checks that read OK" });
    await expect(ex).toHaveAttribute("aria-valuetext", /^\d of 9 checks read OK$/);
    const notSent = await page.locator('[data-testid^="check-execution-"]').filter({ hasText: "Not reported" }).count();
    if (notSent > 0) await expect(page.getByTestId("checks-execution")).toContainText(`${notSent} not reported, so not known to be OK.`);
    expect(await scan(page)).toEqual([]);
  });
});
