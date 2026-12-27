import { expect, scan, test } from "./fixtures";

// Today as the cockpit: the first engine's four figures per account, every app's health at a glance, and the
// readiness checklist as a meter.
test.describe("today: the first engine's figures, health at a glance, readiness as a meter", () => {
  test("the first engine's four figures, from its newest snapshot", async ({ page }) => {
    await page.goto("/today");
    const figures = page.getByTestId("today-options").getByTestId("today-figures");
    await expect(figures).toHaveCount(1);
    for (const label of ["Budget used", "Positions", "Working orders", "Latches"]) await expect(figures).toContainText(label);
    await expect(figures).not.toContainText("Not known");
    await expect(page.getByTestId("today-options").locator("[data-sourced-block]")).toHaveCount(0);
    expect(await scan(page)).toEqual([]);
  });

  test("a late snapshot frames the figures as late, and never says 'all protected'", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/today");
    await expect(page.getByTestId("today-figures")).toContainText(/All protected at broker|not protected|not confirmed/);
    await scenario("stale");
    await page.goto("/today");
    const card = page.getByTestId("today-options");
    await expect(card.locator('[data-sourced-block="late"]')).toBeVisible();
    await expect(card.getByTestId("today-figures")).not.toContainText(/^All protected/);
  });

  test("with the snapshot not read, every figure is 'Not known', never a zero", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/today");
    const figures = page.getByTestId("today-options").getByTestId("today-figures");
    await expect(figures).toBeVisible();
    await expect(figures.getByText("Not known")).toHaveCount(4);
    await expect(page.getByTestId("today-options").locator('[data-sourced-block="unknown"]')).toBeVisible();
  });

  test("every app's health is on its own line, word beside name, and readiness is a meter with its words", async ({ page }) => {
    await page.goto("/today");
    // The health section streams in after the frame: wait for it before counting (count() does not wait).
    await expect(page.getByTestId("health-apps")).toBeVisible();
    const apps = page.getByTestId("health-apps").getByRole("listitem");
    expect(await apps.count()).toBeGreaterThan(1);
    for (const app of await apps.all()) await expect(app.locator('[data-slot="badge"]')).toHaveCount(1);
    const meter = page.getByTestId("today-readiness").getByRole("meter", { name: "Checklist" });
    await expect(meter).toHaveAttribute("aria-valuetext", /^\d+ of \d+ items done$/);
  });
});
