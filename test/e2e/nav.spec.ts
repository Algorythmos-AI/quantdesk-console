import { expect, scan, test } from "./fixtures";

// Five places, then the pages of the place the reader is in, where it has more than one.
const PLACES: [string, string, string[]][] = [
  ["Home", "/", ["Home", "Radar"]],
  ["Last night", "/last-night", []],
  ["Scorecard", "/trades", []],
  ["Controls", "/switch", ["Switch", "Live", "Today", "Risk"]],
  ["System", "/operations", ["Operations", "Host", "Engineering", "Options", "Calendar", "Readiness", "TCA", "Drift", "Research", "Gap Hunternext phase"]],
];

test.describe("the five places", () => {
  test("each place leads to its first page and shows its own pages, the page marked as current", async ({ page }) => {
    await page.goto("/today");
    const nav = page.getByRole("navigation", { name: "Sections" });
    await expect(nav.getByTestId("nav-sections").getByRole("link")).toHaveText(PLACES.map(([p]) => p));
    for (const [place, first, pages] of PLACES) {
      const link = nav.getByTestId("nav-sections").getByRole("link", { name: place, exact: true });
      await link.click();
      await expect(page).toHaveURL(new RegExp(`:\\d+${first}$`));
      await expect(link).toHaveAttribute("aria-current", pages.length > 0 ? "true" : "page");
      if (pages.length === 0) await expect(nav.getByTestId("nav-pages")).toHaveCount(0);
      else {
        await expect(nav.getByTestId("nav-pages").getByRole("link")).toHaveText(pages);
        await expect(nav.getByTestId("nav-pages").getByRole("link").first()).toHaveAttribute("aria-current", "page");
      }
    }
  });

  test("every page keeps its address and is found under its place", async ({ page }) => {
    for (const [place, , pages] of PLACES) {
      for (const label of pages) {
        const name = label.replace("next phase", "");
        await page.goto(name === "Home" ? "/" : `/${name.toLowerCase().replace(" ", "-")}`);
        const nav = page.getByRole("navigation", { name: "Sections" });
        await expect(nav.getByTestId("nav-sections").getByRole("link", { name: place, exact: true })).toHaveAttribute("aria-current", "true");
        await expect(nav.getByTestId("nav-pages").getByRole("link", { name: new RegExp(`^${name}`) })).toHaveAttribute("aria-current", "page");
      }
    }
  });

  test("on any screen every place and every page of it is in view, with nothing to scroll to, and Stop with them", async ({ page }) => {
    for (const path of ["/", "/trades", "/operations"]) {
      await page.goto(path);
      const nav = page.getByRole("navigation", { name: "Sections" });
      for (const link of await nav.getByRole("link").all()) {
        await expect(link).toBeInViewport({ ratio: 1 });
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(40);
      }
      await expect(page.getByTestId("rail-stop")).toBeInViewport({ ratio: 1 });
      const overflow = await nav.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    }
    expect(await scan(page)).toEqual([]);
  });

  test("on a phone the places stay at the foot of the screen, and the end of the page is not under them", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/");
    const bar = page.getByTestId("nav-sections");
    // The device's own times are drawn a moment after the page and make it longer: the end is measured after them.
    await expect(page.getByTestId("local-time").first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(bar).toBeInViewport({ ratio: 1 });
    const end = await page.getByTestId("morning-zones").boundingBox();
    expect(end!.y + end!.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
    for (const link of await bar.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});
