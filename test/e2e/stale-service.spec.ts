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

  test("Live: the live account check from a STALE execution reads Not known, never OK", async ({ page, scenario }) => {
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

  test("Calendar: market-data's calendar check from a STALE service reads Not known, never OK", async ({ page, scenario }) => {
    await scenario("stale_service");
    await page.goto("/calendar");
    const check = page.getByTestId("calendar-check");
    await expect(check).toContainText("Not known (service down, STALE)");
    await expect(check.locator('[data-slot="badge"][data-tone="good"]')).toHaveCount(0);
  });

  test("Live: each engine's budget used and left from a late snapshot is framed as late figures", async ({ page, scenario }) => {
    await scenario("stale");
    await page.goto("/live");
    const budget = page.locator('[data-testid^="engine-"] [data-sourced-block="late"]').filter({ hasText: "Budget used" });
    await expect(budget.first()).toContainText("Late figures: these may no longer hold");
  });

  test("Live: the budget from a fresh snapshot is not framed", async ({ page }) => {
    await page.goto("/live");
    await expect(page.locator('[data-testid^="engine-"] [data-sourced-block]')).toHaveCount(0);
  });

  test("Risk: an old control document's Armed is late, as on Live", async ({ page, scenario }) => {
    await scenario("control_old");
    await page.goto("/risk");
    const arming = page.getByTestId("risk-arming");
    await expect(arming).toContainText("Armed, but late");
    await expect(arming.getByTestId("armed-late")).toContainText("The control state is late: this may no longer hold.");
  });

  test("Risk: Armed turns late in the browser when the control state passes its limit with no new draw", async ({ page }) => {
    await page.clock.install();
    await page.goto("/risk");
    const arming = page.getByTestId("risk-arming");
    await expect(arming).toContainText("Armed");
    await expect(arming.locator('[data-sourced="late"]')).toHaveCount(0);
    await page.route(/_rsc=/, () => undefined);
    await page.clock.runFor(35_000);
    await expect(arming.locator('[data-sourced="late"]')).toContainText("late: this may no longer hold");
  });

  test("Risk: an old control document's Not armed is late too, as on Live", async ({ page, scenario }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: "Disarm" }).click();
    await page.getByRole("dialog").getByLabel("Account").selectOption("live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Disarm" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Disarmed and audited");
    await scenario("control_old");
    await page.goto("/risk");
    const arming = page.getByTestId("risk-arming");
    await expect(arming).toContainText("Not armed, but late");
    await expect(arming.getByTestId("armed-late")).toContainText("The control state is late: this may no longer hold.");
  });

  test("Live: a late snapshot row's own health OK is said as late, never a plain green OK", async ({ page, scenario }) => {
    await scenario("stale");
    await page.goto("/live");
    const health = page.locator('[data-testid^="engine-"] [data-testid="engine-health"]');
    expect(await health.count()).toBeGreaterThan(0);
    for (const h of await health.all()) {
      await expect(h).toContainText("OK, but late");
      await expect(h.locator('[data-slot="badge"][data-tone="good"]')).toHaveCount(0);
    }
  });

  test("Live: a current heartbeat's down reconcile stays a red Down, never Not known", async ({ page, scenario }) => {
    await scenario("reconcile_down");
    await page.goto("/live");
    await expect(page.getByTestId("reconcile-unknown")).toHaveCount(0);
    const rec = page.getByRole("region", { name: "Live account check" });
    await expect(rec.locator('[data-slot="badge"][data-tone="bad"]')).toContainText("Down");
    await expect(rec).toContainText("UNKNOWN_POSITION");
  });

  test("Host: a current degraded heartbeat keeps its Down check red and counts its OK checks", async ({ page, scenario }) => {
    await scenario("reconcile_down");
    await page.goto("/host");
    await expect(page.getByTestId("doubt-execution")).toHaveCount(0);
    await expect(page.getByTestId("check-execution-journal")).toContainText("OK");
    await expect(page.getByTestId("checks-execution").getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", /^[1-9] of 9 checks read OK$/);
  });
});
