import { expect, scan, test } from "./fixtures";

// The strip's market phase, its clocks and the arming countdown. The mock calendar opens 09:30 to 16:00 New York on
// weekdays, and the mock arming window ends four hours after the fixtures are built.
test.describe("the strip: market phase, clocks and the arming countdown", () => {
  test("says the market phase with the time to the next change, both clocks, and when the arming ends", async ({ page }) => {
    await page.goto("/trades");
    const market = page.getByTestId("market-phase");
    await expect(market).toHaveAttribute("data-state", /^(open|closed)$/);
    await expect(market).toContainText(/Market (open|closed)/);
    await expect(market).toContainText(/(opens|closes) in \d/);
    await expect(page.getByTestId("ny-clock")).toContainText(/^\d{2}:\d{2} New York$/);
    await expect(page.getByTestId("sydney-clock")).toContainText(/^\d{2}:\d{2} Sydney$/);
    await expect(page.getByTestId("arm-ends")).toHaveText(/^arming ends in [34] h \d{2} min$/);
    expect(await scan(page)).toEqual([]);
  });

  test("a calendar that cannot be read is 'Market hours not known', never a guess", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/trades");
    const market = page.getByTestId("market-phase");
    await expect(market).toHaveAttribute("data-state", "unknown");
    await expect(market).toHaveText("Market hours not known");
  });

  test("with every read failing, no arming end is said, and the market hours are not known", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/trades");
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "unknown");
    await expect(page.getByTestId("market-phase")).toHaveAttribute("data-state", "unknown");
    await expect(page.getByTestId("arm-ends")).toHaveCount(0);
  });

  test("a late control read says no arming end", async ({ page, scenario }) => {
    await scenario("control_old");
    await page.goto("/trades");
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "unknown");
    await expect(page.getByTestId("arm-ends")).toHaveCount(0);
  });
});
