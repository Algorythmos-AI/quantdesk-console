import { expect, scan, test } from "./fixtures";

// The safety card's verdict in a tinted frame, and switches that read plainly off from a fresh source folded into
// chips. Anything on, late, unknown or with a reason keeps its whole tile; nothing folds while the verdict is unknown.
const panel = (page: import("@playwright/test").Page) => page.getByTestId("safety-panel");
const chips = (page: import("@playwright/test").Page) => panel(page).getByRole("list", { name: "Switches that read off" });

test.describe("safety card: verdict, tiles and chips", () => {
  test("all clear: the verdict is its word, and the plainly off switches are chips", async ({ page }) => {
    await page.goto("/today");
    await expect(panel(page).locator("[data-verdict]")).toHaveText("All clear");
    await expect(chips(page).getByTestId("tile-kill-root")).toBeVisible();
    await expect(chips(page).getByTestId("tile-kill-root")).toContainText("Off");
    // Arming has a reason (its window), so it keeps its tile.
    await expect(chips(page).getByTestId("tile-arm-live-main")).toHaveCount(0);
    await expect(panel(page).getByTestId("tile-arm-live-main")).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });

  test("a latch that is on keeps its whole tile, outside the chips, and the verdict says so", async ({ page, scenario }) => {
    await scenario("latched");
    await page.goto("/today");
    await expect(panel(page)).toHaveAttribute("data-overall", "on");
    const tile = panel(page).getByTestId("tile-latch-gap_hunter");
    await expect(tile).toBeVisible();
    await expect(tile).toContainText("Latched");
    await expect(chips(page).getByTestId("tile-latch-gap_hunter")).toHaveCount(0);
    expect(await scan(page)).toEqual([]);
  });

  test("an unknown verdict folds nothing: every switch keeps its tile and its reason", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/today");
    await expect(panel(page)).toHaveAttribute("data-overall", "unknown");
    await expect(chips(page)).toHaveCount(0);
    await expect(panel(page).getByTestId("tile-kill-root")).toContainText("could not be read");
    expect(await scan(page)).toEqual([]);
  });

  test("a chip goes back to a whole tile, with its reason, when its source goes late in the browser", async ({ page, scenario }) => {
    await scenario("aging");
    await page.goto("/today");
    await expect(chips(page).getByTestId("tile-latch-options_clone")).toBeVisible();
    await expect(panel(page)).toHaveAttribute("data-overall", "stale", { timeout: 9000 });
    await expect(chips(page).getByTestId("tile-latch-options_clone")).toHaveCount(0);
    const tile = panel(page).getByTestId("tile-latch-options_clone");
    await expect(tile).toBeVisible();
    await expect(tile).toContainText("Clear, but late");
    await expect(tile).toContainText("may no longer hold");
  });
});

test("the largest limits the schema allows stay inside their tiles on every width", async ({ page, scenario }) => {
  await scenario("huge_limits");
  await page.goto("/live");
  const tiles = page.getByTestId("dollar-limits").locator("> div");
  await expect(tiles.first()).toContainText("US$100,000,000.00");
  for (const t of await tiles.all()) {
    const spill = await t.evaluate((el) => [...el.querySelectorAll("dd")].some((d) => d.scrollWidth > d.clientWidth + 1 || d.getBoundingClientRect().right > el.getBoundingClientRect().right + 1));
    expect(spill).toBe(false);
  }
});
