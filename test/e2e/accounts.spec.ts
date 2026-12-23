import { expect, test } from "./fixtures";

// An engine's snapshot is one row per account. Every page reads them all, never only the first: a second account's
// position, kill or latch is said, named by its account. A row that could not be read is said as "Not known" with its
// count, and the safety verdict is then unknown, never all clear.
test.describe("every account's row of a snapshot", () => {
  test("the safety card has each account's kill and latch, and the second account's are read", async ({ page, scenario }) => {
    await scenario("two_accounts");
    await page.goto("/gap-hunter");
    await expect(page.getByTestId("tile-kill-gap_hunter@live-main")).toBeVisible();
    await expect(page.getByTestId("tile-kill-gap_hunter@live-second")).toBeVisible();
    await expect(page.getByTestId("tile-latch-gap_hunter@live-second")).toContainText("Gap Hunter, live-second latch");
  });

  test("an engine's page says what each account is doing, named by its account", async ({ page, scenario }) => {
    await scenario("two_accounts");
    await page.goto("/gap-hunter");
    const now = page.getByTestId("now-state");
    await expect(now.locator("[data-account]")).toHaveCount(2);
    await expect(now.locator('[data-account="live-main"]')).toContainText("In a trade");
    await expect(now.locator('[data-account="live-second"]')).toContainText("Gap Hunter · live-second");
    await expect(now.locator('[data-account="live-second"]')).toContainText("Position without a stop");
  });

  test("Live draws a block for each account and lists the positions of both", async ({ page, scenario }) => {
    await scenario("two_accounts");
    await page.goto("/live");
    const card = page.getByTestId("engine-gap_hunter");
    await expect(card.locator("[data-account]")).toHaveCount(2);
    await expect(card.locator('[data-account="live-second"]')).toContainText("Gap Hunter · live-second");
  });

  test("Live names each position's account when an engine reports more than one", async ({ page, scenario }) => {
    await scenario("two_accounts");
    await page.goto("/live");
    const row = (account: string) => page.locator(`[data-testid="engine-gap_hunter"] [data-testid="position-row"][data-position-account="${account}"]`);
    await expect(row("live-main")).toHaveCount(1);
    await expect(row("live-second")).toContainText("live-second");
    await expect(page.getByTestId("engine-gap_hunter").getByRole("columnheader", { name: "Account" })).toBeVisible();
  });

  test("Live names the readable account's positions when another account's row was skipped", async ({ page, scenario }) => {
    await scenario("bad_account_row");
    await page.goto("/live");
    await expect(page.locator('[data-testid="engine-gap_hunter"] [data-testid="position-row"][data-position-account="live-main"]')).toContainText("live-main");
    await expect(page.getByTestId("engine-gap_hunter").getByRole("columnheader", { name: "Account" })).toBeVisible();
  });

  test("Live names no account when an engine reports only one", async ({ page }) => {
    await page.goto("/live");
    await expect(page.getByTestId("engine-gap_hunter").getByRole("columnheader", { name: "Account" })).toHaveCount(0);
  });

  test("Risk shows no engines' total when an engine reports only another account than the armed one, and keeps the broker's count", async ({ page, scenario }) => {
    await scenario("other_account_only");
    await page.goto("/risk");
    const room = page.getByTestId("room");
    await expect(room).toContainText("Positions held");
    await expect(room.getByText("Not known", { exact: true })).toHaveCount(1);
    await expect(room).toContainText("Positions held at the broker: 0; the limit is 2");
    await expect(room).toContainText("How many the engines list is not known.");
    await expect(page.getByText(/has no row for the armed account/)).toBeVisible();
  });

  test("Risk has a line for each account", async ({ page, scenario }) => {
    await scenario("two_accounts");
    await page.goto("/risk");
    await expect(page.locator('[data-testid="risk-gap_hunter"][data-account="live-second"]')).toContainText("Gap Hunter · live-second");
    await expect(page.getByTestId("risk-gap_hunter")).toHaveCount(2);
  });

  test("an account row that could not be read is said as not known, and the verdict is never all clear", async ({ page, scenario }) => {
    await scenario("bad_account_row");
    await page.goto("/gap-hunter");
    await expect(page.getByTestId("now-state")).toContainText("In a trade");
    await expect(page.getByTestId("accounts-skipped-gap_hunter")).toContainText("1 account row of this engine's snapshot could not be read");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "unknown");
    await expect(page.getByTestId("tile-latch-gap_hunter@unread")).toContainText("Not known");
  });

  test("a read whose every row could not be read is never said as \"no snapshot yet\"", async ({ page, scenario }) => {
    await scenario("no_readable_row");
    await page.goto("/gap-hunter");
    const now = page.getByTestId("now-state");
    await expect(now.getByTestId("accounts-skipped-gap_hunter")).toContainText("1 account row");
    await expect(now).not.toContainText("No snapshot yet");
    await expect(page.getByTestId("tile-latch-gap_hunter")).toContainText("Unknown");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "unknown");
  });

  test("Live, Risk and Calendar say an unreadable account row, never leave it out", async ({ page, scenario }) => {
    await scenario("bad_account_row");
    await page.goto("/live");
    await expect(page.getByTestId("engine-gap_hunter").getByTestId("accounts-skipped-gap_hunter")).toBeVisible();
    await page.goto("/risk");
    await expect(page.getByTestId("risk-engines").getByTestId("accounts-skipped-gap_hunter")).toBeVisible();
    await page.goto("/calendar");
    await expect(page.getByTestId("calendar-held-unknown")).toContainText("Gap Hunter");
  });
});
