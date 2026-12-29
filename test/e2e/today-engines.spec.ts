import { expect, test } from "./fixtures";

// Today answers "is anything open, and is it protected?" for every engine, not only the first: the safety card
// judges switches only, so a position with no stop at the broker must show on Today by its own line.
test.describe("Today's line for each other engine", () => {
  test("a protected position says so", async ({ page }) => {
    await page.goto("/today");
    const row = page.getByTestId("today-engine-gap_hunter");
    await expect(row).toContainText("1 position, protected at broker");
    await expect(row.locator("[data-sourced-block]")).toHaveCount(0);
  });

  test("a position with no stop at the broker is said in red words, and the verdict above it is not all clear", async ({ page, scenario }) => {
    await scenario("unprotected");
    await page.goto("/today");
    await expect(page.getByTestId("today-engine-gap_hunter")).toContainText("not protected at broker");
    await expect(page.getByTestId("today-engine-gap_hunter").locator('[data-tone="bad"]')).toBeVisible();
    const panel = page.getByTestId("safety-panel");
    await expect(panel).toHaveAttribute("data-overall", "unprotected");
    await expect(panel.locator("[data-verdict]")).toHaveText("Position not protected");
    await expect(panel).toContainText("1 position has no protective stop at the broker. Every switch reads off.");
    await expect(panel).not.toContainText("All clear");
    await expect(page.getByTestId("tile-protect-gap_hunter")).toContainText("Not protected");
  });

  test("a stop that covers part of a position is not called no stop, and is still red", async ({ page, scenario }) => {
    await scenario("partly_protected");
    await page.goto("/today");
    const panel = page.getByTestId("safety-panel");
    await expect(panel).toHaveAttribute("data-overall", "unprotected");
    await expect(panel).toContainText("1 position is not fully protected at the broker.");
    await expect(panel).not.toContainText("no protective stop");
  });

  test("delivered shares no engine lists: never all clear, on Today and Live, and Risk counts them", async ({ page, scenario }) => {
    await scenario("delivered");
    for (const path of ["/today", "/live"]) {
      await page.goto(path);
      const panel = page.getByTestId("safety-panel");
      await expect(panel).toHaveAttribute("data-overall", "unknown");
      await expect(panel).toContainText("The broker holds 1 position that no engine lists");
      await expect(panel).not.toContainText("All clear");
    }
    await page.goto("/risk");
    await expect(page.getByTestId("room")).toContainText("every position at the broker. The engines list 0.");
    await expect(page.getByRole("meter", { name: "Positions held" })).toHaveAttribute("aria-valuetext", "Positions held at the broker: 1; the limit is 2");
  });

  test("a kill beside an unprotected position: the verdict says both", async ({ page, scenario }) => {
    await scenario("unprotected_killed");
    await page.goto("/today");
    const panel = page.getByTestId("safety-panel");
    await expect(panel).toHaveAttribute("data-overall", "on");
    await expect(panel).toContainText("At least one kill or latch is in force. 1 position has no protective stop at the broker.");
  });

  test("a late snapshot frames the line as late, never as current", async ({ page, scenario }) => {
    await scenario("stale");
    await page.goto("/today");
    const row = page.getByTestId("today-engine-gap_hunter");
    await expect(row.locator('[data-sourced-block="late"]')).toBeVisible();
    await expect(row).toContainText("Late figures");
    // A late snapshot never shows a position as protected in the good tone: it is the last known reading.
    await expect(row.locator('[data-tone="good"]')).toHaveCount(0);
    await expect(row).toContainText("Last known: 1 position, protected at broker");
  });
  test("a position flagged protected with no stop order on file is not called protected", async ({ page, scenario }) => {
    await scenario("flag_no_stop_id");
    await page.goto("/today");
    const row = page.getByTestId("today-engine-gap_hunter");
    await expect(row).toContainText("protection not confirmed: no stop id");
    await expect(row).not.toContainText("protected at broker");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "unknown");
    await expect(page.getByTestId("tile-protect-gap_hunter")).toContainText("Stop not confirmed");
  });
  test("a bare position and an unconfirmed one are both said: one reading never hides the other", async ({ page, scenario }) => {
    await scenario("mixed_protection");
    await page.goto("/today");
    const row = page.getByTestId("today-engine-gap_hunter");
    await expect(row).toContainText("1 position not protected at broker");
    await expect(row).toContainText("1 position, protection not confirmed: no stop id");
    await expect(row).not.toContainText("1 position, protected at broker");
    await expect(row).not.toContainText("all protected at broker");
  });
  test("each account's row is said: an unprotected position on a second account is never left off", async ({ page, scenario }) => {
    await scenario("two_accounts");
    await page.goto("/today");
    const row = page.getByTestId("today-engine-gap_hunter");
    await expect(row.locator('[data-account="live-second"]')).toContainText("Gap Hunter · live-second");
    await expect(row.locator('[data-account="live-second"]')).toContainText("1 position not protected at broker");
    await expect(row.locator("[data-account]")).toHaveCount(2);
  });
  test("an account row that could not be read is said as not known, never left out", async ({ page, scenario }) => {
    await scenario("bad_account_row");
    await page.goto("/today");
    const row = page.getByTestId("today-engine-gap_hunter");
    await expect(row).toContainText("1 position, protected at broker");
    await expect(page.getByTestId("today-engine-skipped-gap_hunter")).toContainText("1 more account row of Gap Hunter could not be read");
  });
});
