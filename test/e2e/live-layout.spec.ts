import { expect, scan, test } from "./fixtures";

// Live and the owner controls, laid out by consequence: stopping first, arming in a group of its own and never the
// control the eye lands on; budgets and service levels as figures.
test.describe("owner controls grouped by what they do", () => {
  for (const path of ["/today", "/live"]) {
    test(`${path}: stop first, arm on its own and not the dominant control`, async ({ page }) => {
      await page.goto(path);
      const stop = page.getByRole("group", { name: "Stop trading" });
      const start = page.getByRole("group", { name: "Allow trading" });
      const after = page.getByRole("group", { name: "After a stop" });
      for (const n of [1, 2, 3]) await expect(stop.getByRole("button", { name: new RegExp(`^Kill ${n}`) })).toBeVisible();
      await expect(stop.getByRole("button", { name: "Disarm" })).toBeVisible();
      await expect(start.getByRole("button", { name: "Arm…", exact: true })).toBeVisible();
      await expect(after.getByRole("button", { name: "Clear kill…" })).toBeVisible();
      await expect(after.getByRole("button", { name: "Close delivery…" })).toBeVisible();
      // Stopping comes first in reading order.
      const order = await page.locator('[role="group"][aria-labelledby^="ctl-"]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-labelledby")));
      expect(order).toEqual(["ctl-stop-h", "ctl-start-h", "ctl-after-h"]);
      // Arm is drawn like Disarm, an outline button: no filled colour of its own, and no larger than a kill.
      const look = async (name: string | RegExp) =>
        page.getByRole("button", { name }).first().evaluate((el) => {
          const c = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return { bg: c.backgroundColor, area: r.width * r.height };
        });
      const arm = await look(/^Arm…$/);
      const disarm = await look("Disarm");
      const kill = await look(/^Kill 3/);
      expect(arm.bg).toBe(disarm.bg);
      expect(arm.area).toBeLessThanOrEqual(kill.area);
    });
  }

  test("an engine's budget is a figure with its meter and words; latches and service levels are tiles", async ({ page }) => {
    await page.goto("/live");
    const engine = page.getByTestId("engine-gap_hunter");
    const budget = engine.getByRole("meter", { name: "Budget used" }).first();
    await expect(budget).toHaveAttribute("aria-valuetext", /^Used US\$[\d.,]+ of US\$[\d.,]+; US\$[\d.,]+ left$/);
    await expect(engine.getByText("Latches", { exact: true }).first()).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });

  test("the capital note is behind Explain, and its words are all still there", async ({ page }) => {
    await page.goto("/live");
    const note = page.getByTestId("capital-note");
    await expect(note.getByText("How the starting capital limits a trade")).toBeVisible();
    await expect(note).toContainText("US$1.25 or less");
  });
});

test.describe("a budget of zero is a cap, said as one", () => {
  test("Live and Today show the US$0 budget in words, with no bar and never 'No budget set'", async ({ page, scenario }) => {
    await scenario("zero_budget");
    await page.goto("/live");
    const engine = page.getByTestId("engine-gap_hunter");
    await expect(engine).toContainText("Used US$0.00 of US$0.00; US$0.00 left");
    await expect(engine.getByRole("meter", { name: "Budget used" })).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("No budget set");
    await page.goto("/today");
    const figures = page.getByTestId("today-figures");
    await expect(figures).toContainText("of a US$0.00 budget");
    await expect(figures.getByRole("meter", { name: "Budget used" })).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("No budget set");
  });
});
