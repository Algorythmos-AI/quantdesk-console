import { expect, scan, test } from "./fixtures";

// quantdesk-execution #45: serve's health carries `calendar_fresh`, degraded CALENDAR_STALE while the held calendar was
// not fetched on today's New York day. Host names it beside the calendar, with an icon and a word. When both calendar
// checks fail, the api's single summary code names only the first (CALENDAR_NOT_COVERED): every page that says why
// execution is not ok names both, from the checks themselves.
test.describe("execution's calendar freshness", () => {
  test("Host: a current heartbeat's calendar_fresh reads OK and counts", async ({ page }) => {
    await page.goto("/host");
    const t = page.getByTestId("check-execution-calendar_fresh");
    await expect(t).toContainText("Calendar fetched today");
    await expect(t.locator('[data-slot="badge"]')).toHaveAttribute("data-tone", "good");
    await expect(t.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(page.getByTestId("checks-execution").getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", "9 of 9 checks read OK");
  });

  test("Host: a stale calendar reads Degraded with its code beside the uncovered calendar, neither OK", async ({ page, scenario }) => {
    await scenario("calendar_stale");
    await page.goto("/host");
    const fresh = page.getByTestId("check-execution-calendar_fresh");
    await expect(fresh.locator('[data-slot="badge"]')).toHaveAttribute("data-tone", "warn");
    await expect(fresh.locator('[data-slot="badge"]')).toContainText("Degraded");
    await expect(fresh.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(fresh).toContainText("calendar stale");
    await expect(page.getByTestId("check-execution-calendar")).toContainText("calendar not covered");
    await expect(page.getByTestId("checks-execution").getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", "7 of 9 checks read OK");
    expect(await scan(page)).toEqual([]);
  });

  test("Today and Operations name both calendar codes, not only the api's first", async ({ page, scenario }) => {
    await scenario("calendar_stale");
    await page.goto("/operations");
    await expect(page.getByTestId("app-execution")).toContainText("CALENDAR_NOT_COVERED, CALENDAR_STALE");
    await page.goto("/today");
    await expect(page.locator("li").filter({ has: page.locator("strong", { hasText: /^execution$/ }) }).filter({ hasText: "degraded (CALENDAR_NOT_COVERED, CALENDAR_STALE)" })).toBeVisible();
  });
});
