import { expect, scan, test } from "./fixtures";
import type { Page } from "@playwright/test";

// Options reads at a glance: under 350 words in view at load, the rest behind Explain. Only explanation folds away:
// a state (not known, late, not reported, unprotected, refused, the fact of an expiry) is always in view.
const BUDGET = 350;
const wordsInView = (page: Page) => page.locator("main").evaluate((m) => (m as HTMLElement).innerText.split(/\s+/).filter(Boolean).length);

test.describe("options: a page to glance at", () => {
  for (const s of ["default", "options_trade"]) {
    test(`${s}: under ${BUDGET} words in view at load`, async ({ page, scenario }) => {
      await scenario(s);
      await page.goto("/options");
      await expect(page.getByTestId("now-state")).toBeVisible();
      await expect(page.getByTestId("focus")).toBeVisible();
      await expect(page.getByTestId("safety-panel")).toBeVisible();
      expect(await wordsInView(page)).toBeLessThan(BUDGET);
      expect(await scan(page)).toEqual([]);
    });
  }

  test("an expiry is in view as a timeline; the rules' sentences open from Explain", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    const banner = page.getByTestId("expiry-banner");
    await expect(banner.getByRole("heading")).toBeVisible();
    const steps = banner.getByRole("list", { name: "Expiry-day rules, New York time" }).getByRole("listitem");
    await expect(steps).toHaveCount(3);
    for (const t of ["14:30", "14:45", "14:55"]) await expect(steps.filter({ hasText: t })).toBeVisible();
    await expect(banner.getByText("Do-not-exercise is sent on anything still held", { exact: false })).toBeHidden();
    await banner.getByText("The rules in full").click();
    await expect(banner.getByText("Do-not-exercise is sent on anything still held", { exact: false })).toBeVisible();
    await expect(banner.getByText("90 min before the close", { exact: false })).toBeVisible();
  });

  test("on a half day the times are the half day's own, never a full day's", async ({ page, scenario }) => {
    await scenario("expiry_half_day");
    await page.goto("/options");
    const banner = page.getByTestId("expiry-banner");
    await expect(banner.getByTestId("expiry-close")).toHaveText("Early close today: 13:00 New York.");
    const steps = banner.getByRole("list", { name: "Expiry-day rules, New York time" }).getByRole("listitem");
    for (const t of ["11:30", "11:45", "11:55"]) await expect(steps.filter({ hasText: t })).toBeVisible();
    await expect(banner).not.toContainText("14:");
    expect(await scan(page)).toEqual([]);
  });

  test("with no calendar the rules carry no clock time", async ({ page, scenario }) => {
    await scenario("expiry_no_calendar");
    await page.goto("/options");
    const banner = page.getByTestId("expiry-banner");
    await expect(banner.getByTestId("expiry-close")).toContainText("not known");
    await expect(banner.getByRole("list", { name: "Expiry-day rules, New York time" })).toContainText("90 min before the close");
    await expect(banner).not.toContainText(/\d\d:\d\d/);
  });

  test("states stay in view: a refusal, the api's count, a missing report and its last arrival", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    await expect(page.getByTestId("refusals")).toBeVisible();
    await expect(page.getByTestId("decisions-source")).toBeVisible();
    await expect(page.getByTestId("decisions-source")).toContainText("The api counts 1 intent");
    const missing = page.getByTestId("fills").getByTestId("not-reported");
    await expect(missing.getByText("Execution quality for today: not reported yet.")).toBeVisible();
    await expect(missing.getByText("Last arrival: never.", { exact: false })).toBeVisible();
    await expect(page.getByTestId("r-now")).toBeVisible();
  });

  test("with the api down, every 'unknown' is in view, none folded", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/options");
    const failed = page.getByTestId("read-failed");
    expect(await failed.count()).toBeGreaterThan(0);
    for (const f of await failed.all()) await expect(f).toBeVisible();
    await expect(page.getByTestId("safety-panel").locator("[data-verdict]")).toBeVisible();
  });

  test("a late snapshot's words and an unprotected position stay in view", async ({ page, scenario }) => {
    await scenario("stale");
    await page.goto("/options");
    for (const l of await page.getByTestId("now-state").locator('[data-sourced="late"]').all()) await expect(l).toBeVisible();
    await scenario("unprotected");
    await page.goto("/options");
    await expect(page.getByTestId("now-state")).toBeVisible();
    await expect(page.locator("main")).not.toContainText(/^All protected/);
  });

  test("the safety card here is compact: a switch that is on keeps its tile; the quiet ones are a count and a link", async ({ page, scenario }) => {
    await page.goto("/options");
    const panel = page.getByTestId("safety-panel");
    await expect(panel.locator("[data-verdict]")).toHaveText("All clear");
    await expect(panel.getByRole("list", { name: "Switches that read off" })).toHaveCount(0);
    await expect(page.getByTestId("safety-compact")).toContainText("5 other switches off, from fresh sources.");
    await expect(page.getByTestId("safety-compact").getByRole("link", { name: "All switches on Today" })).toHaveAttribute("href", "/today");
    await scenario("latched");
    await page.goto("/options");
    await expect(panel).toHaveAttribute("data-overall", "on");
    await expect(panel.getByTestId("tile-latch-gap_hunter")).toBeVisible();
    await expect(panel.getByTestId("tile-latch-gap_hunter")).toContainText("Latched");
  });

  test("a refusal says its reason in a few words, and how it was worked out opens from Explain", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    const r = page.getByTestId("refusals");
    await expect(r.getByText("Too dear to size.", { exact: true })).toBeVisible();
    await expect(r.getByText("SIZE_ZERO")).toBeVisible();
    await r.getByText("Why it was refused").click();
    await expect(r.getByText("one contract must ask US$1.25 or less", { exact: false })).toBeVisible();
  });
});
