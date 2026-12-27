import { expect, scan, test } from "./fixtures";

// Rule 7 on Host: the count and the list come from every check a heartbeat sends. A failing check Host has no line
// for still appears, with an icon, a word and its code, and counts against the service; a service whose own status
// is not ok is never drawn all green.
test.describe("Host: every check a service sends", () => {
  test("a failing check Host names (execution's pager) and one it does not (market-data's route_bars) both show and count", async ({ page, scenario }) => {
    await scenario("unlisted_failing");
    await page.goto("/host");
    const pager = page.getByTestId("check-execution-pager");
    await expect(pager.locator('[data-slot="badge"]')).toHaveAttribute("data-tone", "warn");
    await expect(pager.locator('[data-slot="badge"]')).toContainText("Degraded");
    await expect(pager.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(pager).toContainText("page lost");
    const route = page.getByTestId("check-market-data-route_bars");
    await expect(route).toContainText("route bars");
    await expect(route.locator('[data-slot="badge"]')).toContainText("Degraded");
    await expect(route.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(route).toContainText("data route forbidden 403");
    for (const service of ["execution", "market-data"]) {
      const meter = page.getByTestId(`checks-${service}`).getByRole("meter", { name: "Checks that read OK" });
      const text = (await meter.getAttribute("aria-valuetext")) ?? "";
      const [okN, , totalN] = text.split(" ");
      expect(Number(okN)).toBeLessThan(Number(totalN));
      await expect(meter).toHaveAttribute("data-tone", "warn");
    }
    // The service's own status is degraded, so it says so even though checks fail too.
    await expect(page.getByTestId("checks-market-data")).toContainText("market-data says it is degraded");
    expect(await scan(page)).toEqual([]);
  });

  test("a check whose status is a word the console does not know reads Unknown status and counts against the service", async ({ page, scenario }) => {
    await scenario("unknown_status_check");
    await page.goto("/host");
    const pager = page.getByTestId("check-execution-pager");
    await expect(pager.locator('[data-slot="badge"]')).toContainText("Unknown status");
    await expect(pager.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(pager).toContainText("page lost");
    await expect(page.getByTestId("checks-execution").getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", "8 of 9 checks read OK");
  });

  test("a check name sent twice shows the worst of the two, not the first", async ({ page, scenario }) => {
    await scenario("duplicate_check");
    await page.goto("/host");
    const pager = page.getByTestId("check-execution-pager");
    await expect(pager).toHaveCount(1);
    await expect(pager.locator('[data-slot="badge"]')).toContainText("Degraded");
    await expect(page.getByTestId("checks-execution").getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", "8 of 9 checks read OK");
  });

  test("a service that says it is degraded while every check reads ok is not drawn all green", async ({ page, scenario }) => {
    await scenario("status_only_degraded");
    await page.goto("/host");
    const tile = page.getByTestId("checks-market-data");
    await expect(tile).toContainText("market-data says it is degraded");
    await expect(tile.getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("data-tone", "warn");
  });

  test("a current healthy desk still reads every check OK, unnamed ones included in the count", async ({ page }) => {
    await page.goto("/host");
    for (const service of ["execution", "market-data"]) {
      const meter = page.getByTestId(`checks-${service}`).getByRole("meter", { name: "Checks that read OK" });
      await expect(meter).toHaveAttribute("aria-valuetext", /^(\d+) of \1 checks read OK$/);
    }
    await expect(page.getByTestId("check-execution-reconcile")).toContainText("OK");
  });

  test("a check with no name and an api check with an unknown status are shown as Unknown, never OK", async ({ page, scenario }) => {
    await scenario("unnamed_checks");
    await page.goto("/host");
    const unnamed = page.getByTestId("check-execution-unnamed_check_1");
    await expect(unnamed.locator('[data-slot="badge"]')).toContainText("Unknown status");
    await expect(page.getByTestId("checks-execution").getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", "9 of 10 checks read OK");
    await page.goto("/operations");
    const api = page.getByTestId("app-api");
    await expect(api.locator('[data-slot="badge"]').first()).toContainText("Unknown status");
    await expect(api).toContainText("PAGE_LOST");
    // The overall word folds in every app's checks: never OK while one of them is not.
    const overall = page.locator("p", { hasText: "Overall:" });
    await expect(overall.locator('[data-slot="badge"]')).not.toContainText("OK");
    await expect(overall.locator('[data-slot="badge"]')).toContainText("Unknown status");
    await expect(page.getByTestId("app-execution").locator('[data-slot="badge"]').first()).toContainText("Unknown status");
    await expect(page.getByTestId("app-execution")).toContainText("unnamed_check_1");
    // Home: Desk health and execution's own badge are not OK, and the reason line names the check.
    await page.goto("/today");
    const desk = page.getByRole("region", { name: "Desk health" });
    await expect(desk.locator('[data-slot="badge"]').first()).toContainText("Unknown status");
    const execution = page.getByTestId("health-apps").locator("li", { hasText: "execution" });
    await expect(execution.locator('[data-slot="badge"]')).toContainText("Unknown status");
    const reasons = page.getByTestId("health-reasons");
    await expect(reasons.locator("li", { hasText: "execution" })).toContainText("unnamed_check_1");
    await expect(reasons.locator("li", { hasText: "api" }).first()).toContainText("PAGE_LOST");
  });
});
