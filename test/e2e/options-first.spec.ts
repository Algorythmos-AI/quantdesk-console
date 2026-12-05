import { expect, PAGES, scan, test } from "./fixtures";

// The options-first desk: the clone is the first engine, Gap Hunter is next phase, and every empty state says what is
// missing, who sends it and which phase delivers it. "first_live" is the desk as production showed it on 2026-12-05.

test("the nav puts Options straight after Today, and labels Gap Hunter as next phase", async ({ page }) => {
  await page.goto("/");
  const links = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(links.nth(0)).toHaveText("Today");
  await expect(links.nth(1)).toHaveText("Options");
  await expect(links.last()).toHaveText("Gap Hunter (next phase)");
});

test.describe("first live day: nothing sent yet", () => {
  test("Today names the missing source and phase, and is never all clear", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/");
    await expect(page.getByTestId("safety-panel")).not.toHaveAttribute("data-overall", "clear");
    await expect(page.getByTestId("health-reasons")).toContainText("execution: has never reported");
    await expect(page.getByTestId("health-reasons")).toContainText("P5 go-live");
    await expect(page.getByTestId("today-options")).toContainText("No snapshot yet");
    await page.getByTestId("today-readiness").getByRole("link").click();
    await expect(page).toHaveURL(/\/readiness$/);
  });
  test("Options says what has not arrived and from whom, and invents nothing", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/options");
    await expect(page.getByTestId("now-state")).toContainText("No snapshot yet");
    await expect(page.getByTestId("now-state").getByTestId("not-reported")).toContainText("Sent by execution");
    await expect(page.getByTestId("now-state").getByTestId("not-reported")).toContainText("Last arrival: never");
    await expect(page.getByTestId("fact-entries-off")).toContainText("Not in snapshot");
    await expect(page.getByTestId("fact-arming")).toContainText("Not armed");
    await expect(page.getByTestId("focus")).toContainText("cloud routines");
    await expect(page.getByTestId("fills")).toContainText("quantdesk-research");
    await expect(page.getByTestId("expiry-banner")).toHaveCount(0);
  });
  test("Gap Hunter is calm while nothing is expected from it", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/gap-hunter");
    await expect(page.getByTestId("next-phase")).toContainText("Not deployed in this phase");
    await expect(page.locator("main [data-tone=bad], main [data-tone=warn]")).toHaveCount(0);
  });
  test("Live explains US$500 and that no limit is set yet", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/live");
    await expect(page.getByTestId("capital-note")).toContainText("US$1.25 or less");
    await expect(page.getByTestId("limits-live-main")).toContainText("No arming record yet");
  });
  for (const path of PAGES) {
    test(`${path} passes the phone accessibility scan with nothing sent`, async ({ page, scenario, isMobile }) => {
      test.skip(!isMobile, "phone project only");
      await scenario("first_live");
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      expect(await scan(page)).toEqual([]);
    });
  }
});

test.describe("options desk with a contract held on its expiry day", () => {
  test("shows the expiry rules, the protected position, its stop, risk and time in trade", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    const banner = page.getByTestId("expiry-banner");
    for (const t of ["14:30", "14:45", "14:55"]) await expect(banner).toContainText(t);
    const row = page.getByTestId("option-position-row");
    await expect(row).toContainText("Protected");
    await expect(row).toContainText("0.80");
    await expect(row).toContainText("US$30.00");
    await expect(row).toContainText("min");
    await expect(row).toContainText("Not in snapshot");
  });
  test("says a refusal in words and lists the day's fills", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    await expect(page.getByTestId("refusals")).toContainText("SIZE_ZERO");
    await expect(page.getByTestId("refusals")).toContainText("US$1.25 or less");
    await expect(page.getByTestId("fill-row").last()).toContainText("entry");
  });
  test("the now line says the clone is in a trade, all protected", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    await expect(page.getByTestId("now-state")).toContainText("In a trade");
  });
});

test.describe("readiness", () => {
  test("draws the committed checklist and says so while the api has none", async ({ page }) => {
    await page.goto("/readiness");
    await expect(page.getByTestId("readiness-source")).toContainText("committed copy");
    await expect(page.getByTestId("item-restore_test")).toContainText("Done");
    await expect(page.getByTestId("item-options_level_2")).toContainText("Open");
    await expect(page.getByTestId("phase-P7")).toContainText("Next phase");
  });
  test("prefers the api's checklist when it serves one", async ({ page, scenario }) => {
    await scenario("readiness_api");
    await page.goto("/readiness");
    await expect(page.getByTestId("readiness-source")).toContainText("From the api, as of 2026-12-06");
  });
});

test("Live shows the four dollar limits of the arming record", async ({ page }) => {
  await page.goto("/live");
  const l = page.getByTestId("dollar-limits");
  for (const v of ["US$5.00", "US$15.00", "US$30.00", "US$120.00"]) await expect(l).toContainText(v);
});
