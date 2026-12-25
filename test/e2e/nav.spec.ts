import { expect, scan, test } from "./fixtures";

// Grouped navigation: four sections and Gap Hunter, then the pages of the section the reader is in.
const SECTIONS: [string, string, string[]][] = [
  ["Desk", "/morning", ["Morning", "Today", "Options", "Live", "Switch"]],
  ["Risk", "/risk", ["Risk", "Calendar", "Readiness"]],
  ["Review", "/trades", ["Trades", "TCA", "Drift", "Research"]],
  ["System", "/operations", ["Operations", "Host", "Engineering"]],
];

test.describe("grouped navigation", () => {
  test("each section leads to its first page and shows its own pages, the page marked as current", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Sections" });
    for (const [section, first, pages] of SECTIONS) {
      await nav.getByTestId("nav-sections").getByRole("link", { name: section, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${first === "/" ? "/$" : `${first}$`}`));
      await expect(nav.getByTestId("nav-sections").getByRole("link", { name: section, exact: true })).toHaveAttribute("aria-current", "true");
      await expect(nav.getByTestId("nav-pages").getByRole("link")).toHaveText(pages);
      await expect(nav.getByTestId("nav-pages").getByRole("link", { name: pages[0], exact: true })).toHaveAttribute("aria-current", "page");
    }
  });

  test("every page keeps the address it always had, and is found under its section", async ({ page }) => {
    for (const [section, , pages] of SECTIONS) {
      for (const label of pages) {
        const href = label === "Today" ? "/" : `/${label.toLowerCase()}`;
        await page.goto(href);
        const nav = page.getByRole("navigation", { name: "Sections" });
        await expect(nav.getByTestId("nav-sections").getByRole("link", { name: section, exact: true })).toHaveAttribute("aria-current", "true");
        await expect(nav.getByTestId("nav-pages").getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
      }
    }
  });

  test("Gap Hunter is a section of its own, marked next phase, with no row of pages", async ({ page }) => {
    await page.goto("/gap-hunter");
    const nav = page.getByRole("navigation", { name: "Sections" });
    await expect(nav.getByRole("link", { name: /^Gap Hunter/ })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: /^Gap Hunter/ })).toContainText("next phase");
    await expect(nav.getByTestId("nav-pages")).toHaveCount(0);
  });

  test("on any screen every section and every page of the section is in view, with nothing to scroll to", async ({ page }) => {
    for (const path of ["/", "/trades"]) {
      await page.goto(path);
      const nav = page.getByRole("navigation", { name: "Sections" });
      for (const link of await nav.getByRole("link").all()) await expect(link).toBeInViewport({ ratio: 1 });
      const overflow = await nav.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    }
    expect(await scan(page)).toEqual([]);
  });
});
