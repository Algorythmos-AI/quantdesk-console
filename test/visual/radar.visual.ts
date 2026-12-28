import { request as pwRequest, type Page } from "@playwright/test";
import { expect, seen, test } from "../e2e/fixtures";
import type { RadarSetup } from "../mock-api/radar";
import { VISUAL_AT } from "../../playwright.visual.config";

// The radar page in the states the owner meets, beside its ordinary picture (`/radar`, pages.visual.ts). The pictures
// are made as that file says: only in CI's image. The frozen instant is Wednesday 2027-01-13, 11:00 New York.
const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8100}`;

async function open(page: Page, path: string, set: RadarSetup, state: string): Promise<void> {
  const ctx = await pwRequest.newContext();
  await ctx.post(`${API}/__radar`, { data: set });
  await ctx.dispose();
  await page.clock.setFixedTime(Date.parse(VISUAL_AT));
  await page.addInitScript(() => {
    const at = performance.now();
    performance.now = () => at;
  });
  await page.goto(path);
  await expect(page.getByText(/: being read\./)).toHaveCount(0);
  await expect(page.locator('[data-testid="desk-env"][data-read="true"]')).toHaveCount(1);
  await expect(seen(page, "radar-head")).toHaveAttribute("data-state", state);
  await page.evaluate(() => document.fonts.ready);
}
async function shot(page: Page, name: string): Promise<void> {
  // A click may have moved the page: the strip that stays in view is drawn where the page stands.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
}

test("the radar is missing", async ({ page }) => {
  await open(page, "/radar", { mode: "none_today" }, "missing");
  await shot(page, "radar-missing");
});
test("the radar could not be read", async ({ page }) => {
  await open(page, "/radar", { mode: "fails" }, "not_known");
  await shot(page, "radar-not-known");
});
test("no session today", async ({ page }) => {
  await open(page, "/radar", { mode: "none_today", today: "closed" }, "none_due");
  await shot(page, "radar-none-due");
});
test("the radar was made too late", async ({ page }) => {
  await open(page, "/radar", { as_of: "2027-01-13T13:10:00Z" }, "too_late");
  await shot(page, "radar-too-late");
});
test("an older day's radar", async ({ page }) => {
  await open(page, "/radar?day=2027-01-12", {}, "on_time");
  await shot(page, "radar-older");
});
test("a radar that carries only its date", async ({ page }) => {
  await open(page, "/radar", { mode: "sparse" }, "on_time");
  await shot(page, "radar-sparse");
});
test("a hostile document, every name opened", async ({ page }) => {
  await open(page, "/radar", { mode: "hostile" }, "on_time");
  await seen(page, "radar-name").locator("summary").click();
  await shot(page, "radar-hostile");
});
test.describe("dark", () => {
  test.use({ colorScheme: "dark" });
  test("the radar in the dark", async ({ page }) => {
    await open(page, "/radar", {}, "on_time");
    await seen(page, "radar-name").first().locator("summary").click();
    await shot(page, "radar-dark");
  });
});
