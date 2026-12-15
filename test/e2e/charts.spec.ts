import { expect, test } from "./fixtures";

// Every chart's words are text at their own size: on a phone the value axis and the value labels must read at the
// page's small size (12 px), not shrink with the drawing. And a chart names no symbol, in its marks or its words.
for (const [path, id] of [["/trades", "r-curve"], ["/trades", "r-bars"], ["/tca", "session-bars"], ["/drift", "session-bars"]] as const) {
  test(`${path} ${id} has a readable value axis and names no symbol`, async ({ page }) => {
    await page.goto(path);
    const chart = page.getByTestId(id).first();
    await expect(chart).toBeVisible();
    const ticks = chart.locator("[data-tick]");
    expect(await ticks.count()).toBeGreaterThanOrEqual(2);
    for (const el of [ticks.first(), ticks.last()]) {
      await expect(el).toBeVisible();
      const px = await el.evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
      expect(px).toBeGreaterThanOrEqual(12);
    }
    await expect(chart).toHaveAttribute("role", "img");
    expect(((await chart.getAttribute("aria-label")) ?? "").length).toBeGreaterThan(10);
    expect(await chart.evaluate((n) => n.outerHTML)).not.toMatch(/\bAAA\b|\bMMM\b/);
  });
}

test("a few bars each carry their value as text", async ({ page }) => {
  await page.goto("/trades");
  const bars = page.getByTestId("r-bars");
  const labels = bars.locator("[data-value-label]");
  await expect(labels).toHaveCount(5);
  await expect(labels.first()).toBeVisible();
  await expect(labels.first()).toHaveText(/^[+−]\d+\.\d{2}R$/);
});

test("value labels that are shown never overlap one another", async ({ page }) => {
  for (const path of ["/trades", "/tca", "/drift"]) {
    await page.goto(path);
    const boxes = await page.locator("[data-value-label]").evaluateAll((els) =>
      els.filter((e) => getComputedStyle(e).display !== "none").map((e) => {
        const r = e.getBoundingClientRect();
        return { l: r.left, r: r.right, t: r.top, b: r.bottom, chart: e.closest("[role=img]")?.getAttribute("aria-label") ?? "" };
      }),
    );
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        if (a.chart !== b.chart) continue;
        const overlap = a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
        expect(overlap, `${path} labels ${i} and ${j}`).toBe(false);
      }
  }
});
