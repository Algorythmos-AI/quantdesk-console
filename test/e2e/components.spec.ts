import { Gauge } from "lucide-react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Explain } from "@/components/ui/explain";
import { Stat } from "@/components/ui/stat";
import type { Page } from "@playwright/test";
import { emit, expect, scan, test } from "./fixtures";

// The shared parts before any page uses them: drawn here with the console's own styles and faces (inside a real page,
// so nothing ships for it), and held to the same axe scan as every page, in both schemes, on a phone.
const SAMPLE = renderToStaticMarkup(
  h(
    Card,
    { id: "parts" },
    h(CardTitle, { icon: Gauge }, "Limits"),
    h(
      "div",
      { className: "mt-3 grid grid-cols-2 gap-3" },
      h(Stat, { label: "Loss today", value: "$120", meter: { value: 120, max: 500, text: "$120 of the $500 limit", tone: "warn" } }),
      h(Stat, { label: "Open risk", value: "Not known", meter: { value: null, max: 250, text: "Not known: the limit is $250" } }),
      h(Stat, { label: "Sessions clean", value: "7 of 10", size: "lg", meter: { value: 7, max: 10, text: "7 of the 10 the gate needs", tone: "good" } }),
    ),
    h(
      "p",
      { className: "mt-3 flex flex-wrap gap-2" },
      ...(["good", "warn", "bad", "info", "neutral"] as const).flatMap((tone) => [
        h(Badge, { key: `${tone}-sm`, tone, children: `${tone} small` }),
        h(Badge, { key: `${tone}-md`, tone, size: "md", children: `${tone} medium` }),
      ]),
    ),
    h(Explain, { className: "mt-3", summary: "Why these limits", open: true, children: h("p", { className: "text-sm" }, "They are the owner's.") }),
  ),
);

/**
 * Draws the parts in a second `main`, next to the page's own, which is hidden and otherwise left alone. The page goes on
 * drawing into its own `main` while the test looks (a pane arriving, an event, the timed redraw), and React takes out
 * only what it put there: emptying that element by hand makes its next change fail on a node that is gone.
 */
async function drawParts(page: Page): Promise<void> {
  await page.locator("main").evaluate((main, html) => {
    const parts = main.cloneNode(false) as HTMLElement;
    parts.innerHTML = `<h1>Parts</h1>${html}`;
    main.removeAttribute("id"); // the skip link leads to the one on screen
    main.style.display = "none";
    main.after(parts);
  }, SAMPLE);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });
    test(`the shared parts pass the accessibility scan in ${scheme}`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "phone project only");
      await page.goto("/today");
      await expect(page.locator("h1")).toBeVisible();
      await drawParts(page);
      await expect(page.locator("#parts")).toBeVisible();
      await expect(page.getByRole("meter")).toHaveCount(2);
      expect(await scan(page)).toEqual([]);
    });
  });
}

test("the page under the shared parts goes on drawing itself, with no error", async ({ page, scenario, isMobile }) => {
  test.skip(!isMobile, "phone project only");
  await page.goto("/today");
  await expect(page.getByTestId("live-link")).toContainText("Live updates on");
  await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
  await drawParts(page);
  await scenario("latched");
  await emit("snapshot");
  // The redraw reached the page's own `main` (an uncaught error in the page fails the test: fixtures.ts).
  await expect(page.getByTestId("safety-panel")).not.toHaveAttribute("data-overall", "clear", { timeout: 5000 });
  await expect(page.locator("#parts")).toBeVisible();
});
