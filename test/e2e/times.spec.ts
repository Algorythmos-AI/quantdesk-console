import AxeBuilder from "@axe-core/playwright";
import { expect, PAGES, test } from "./fixtures";

// Times are read in New York, never as a raw ISO string (the ISO stays in each <time>'s dateTime and title), and no
// two regions on a page share one name.

for (const path of PAGES) {
  test(`${path}: no ISO time in the visible text, and every landmark has its own name`, async ({ page }) => {
    await page.goto(path);
    await page.waitForFunction(() => document.title.trim().length > 0);
    const text = await page.locator("body").innerText();
    expect(text.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/g) ?? []).toEqual([]);
    const r = await new AxeBuilder({ page }).withRules(["landmark-unique"]).analyze();
    expect(r.violations.map((v) => v.nodes.map((n) => n.target.join(" ")))).toEqual([]);
  });
}

test("arming says until when in New York, with a countdown", async ({ page }) => {
  await page.goto("/live");
  const armed = page.getByText(/until \w{3}, \w{3} \d{1,2}, \d{2}:\d{2} New York, in \d/);
  await expect(armed.first()).toBeVisible();
});

test("no order event today: the last arrival is New York time, never a raw ISO instant", async ({ page, scenario }) => {
  await scenario("no_events_today");
  for (const path of ["/options"]) {
    await page.goto(path);
    const empty = page.getByTestId("not-reported").filter({ hasText: "Order events today" });
    await expect(empty.first()).toContainText("Last arrival:");
    await expect(empty.first().locator("time")).toHaveCount(1);
    const text = await page.locator("body").innerText();
    expect(text.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/g) ?? []).toEqual([]);
  }
});
