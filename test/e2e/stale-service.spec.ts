import { expect, scan, test } from "./fixtures";

// Rule 7: a service that is not ok (here STALE: the api last heard it 15 minutes ago) still carries the checks of its
// last heartbeat. Host and Live draw each of them as not known, with an icon and words, and count none as OK. The room
// left on Risk goes late with the snapshot it is counted from.
test.describe("a service that is not ok, and a room left from a late snapshot", () => {
  test("Host: a STALE service's last checks read Not known, none OK, and the meter counts none", async ({ page, scenario }) => {
    await scenario("stale_service");
    await page.goto("/host");
    for (const service of ["market-data", "execution"]) {
      const card = page.getByRole("region", { name: service });
      await expect(page.getByTestId(`doubt-${service}`)).toContainText(`${service} is down, STALE`);
      const tiles = page.locator(`[data-testid^="check-${service}-"]`);
      const sent = tiles.filter({ hasNot: page.getByText("Not reported", { exact: true }) });
      expect(await sent.count()).toBeGreaterThan(0);
      for (const t of await sent.all()) {
        await expect(t).toContainText("Not known (service down, STALE)");
        await expect(t.locator('[data-slot="badge"] svg')).toHaveCount(1);
      }
      await expect(card.locator('[data-slot="badge"][data-tone="good"]')).toHaveCount(0);
      await expect(page.getByTestId(`checks-${service}`).getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", /^0 of \d checks read OK$/);
      await expect(page.getByTestId(`checks-${service}`)).toContainText("not known: the service is down, STALE.");
    }
    expect(await scan(page)).toEqual([]);
  });

  test("Live: Reconcile from a STALE execution reads Not known, never OK", async ({ page, scenario }) => {
    await scenario("stale_service");
    await page.goto("/live");
    const rec = page.getByTestId("reconcile-unknown");
    await expect(rec).toContainText("Not known (service down, STALE)");
    await expect(rec).toContainText("last said OK");
    await expect(rec.locator('[data-slot="badge"]')).toHaveAttribute("data-tone", "warn");
  });

  test("Risk: the room left from a late snapshot is framed as late figures, at the draw", async ({ page, scenario }) => {
    await scenario("stale");
    await page.goto("/risk");
    const block = page.locator('[data-sourced-block]').filter({ has: page.getByTestId("room") });
    await expect(block).toHaveAttribute("data-sourced-block", "late");
    await expect(block).toContainText("Late figures: these may no longer hold");
    // Each engine's budget left goes late with its own row too.
    await expect(page.getByTestId("risk-engines").locator('[data-sourced-block="late"]').first()).toBeVisible();
  });

  test("Risk: the room left turns late in the browser when its snapshot passes its limit", async ({ page, scenario }) => {
    await scenario("aging");
    await page.goto("/risk");
    const block = page.locator('[data-sourced-block]').filter({ has: page.getByTestId("room") });
    await expect(block).toHaveAttribute("data-sourced-block", "late", { timeout: 9000 });
  });

  test("Risk: the room left from fresh snapshots is not framed", async ({ page }) => {
    await page.goto("/risk");
    await expect(page.getByTestId("room")).toBeVisible();
    await expect(page.locator('[data-sourced-block]')).toHaveCount(0);
  });
});
