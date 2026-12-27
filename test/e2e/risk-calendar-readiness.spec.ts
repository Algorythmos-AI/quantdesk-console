import { expect, scan, test } from "./fixtures";

// Readiness, Calendar and Risk at a glance: the phases as a stepper, the week ahead as a strip, the room left as meters.
test.describe("readiness, calendar and risk at a glance", () => {
  test("Readiness: the checklist as a meter, and every phase in order on a stepper with the current one marked", async ({ page }) => {
    await page.goto("/readiness");
    const meter = page.getByTestId("readiness-summary").getByRole("meter", { name: "Checklist" });
    await expect(meter).toHaveAttribute("aria-valuetext", /^\d+ of \d+ items done$/);
    const steps = page.getByTestId("phase-stepper").getByRole("listitem");
    expect(await steps.count()).toBe(await page.getByTestId("phases").locator("tbody tr").count());
    const current = page.getByTestId("phase-stepper").locator('[aria-current="step"]');
    await expect(current).toHaveCount(1);
    await expect(current).toContainText("In progress");
    expect(await scan(page)).toEqual([]);
  });

  test("Calendar: the week ahead as a strip, today marked, a half day and a closed day in words", async ({ page }) => {
    await page.goto("/calendar");
    const week = page.getByTestId("calendar-week").getByRole("listitem");
    await expect(week).toHaveCount(7);
    const today = page.getByTestId("calendar-week").locator('[aria-current="date"]');
    await expect(today).toHaveCount(1);
    await expect(today).toContainText("Today");
    for (const li of await week.all()) await expect(li).toContainText(/Open|Half day|Closed/);
    await expect(page.getByTestId("calendar-day").first()).toBeHidden();
    await page.getByText(/^All \d+ days as a table$/).click();
    await expect(page.getByTestId("calendar-day").first()).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });

  test("Calendar: today's half day closes at 13:00 New York, whatever offset the calendar writes it in", async ({ page, scenario }) => {
    // The mock writes the close in UTC, as an instant: read as text it would say 18:00, or 17:00 in summer.
    await scenario("expiry_half_day");
    await page.goto("/calendar");
    await expect(page.getByTestId("calendar-session")).toContainText("9:30 to 13:00 New York");
    await expect(page.getByTestId("calendar-session")).toContainText("options flat by 11:45");
  });

  test("Risk says a limit is passed though one engine's snapshot could not be read", async ({ page, scenario }) => {
    await scenario("over_limit_unread");
    await page.goto("/risk");
    const room = page.getByTestId("room");
    await expect(room.getByRole("meter", { name: "Positions held" })).toHaveAttribute("aria-valuetext", "Positions held at the broker: 3; the limit is 2");
    await expect(room).toContainText("Over the limit");
    await expect(room).toContainText("How many the engines list is not known.");
    await expect(room).not.toContainText("The engines list");
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "unknown");
    await expect(page.getByTestId("tile-protect-broker@live-main")).toContainText("Not every engine's snapshot is here to compare");
    await expect(page.getByTestId("safety-panel")).not.toContainText("no engine lists");
  });

  test("Calendar: with no calendar, no week is drawn from a guess", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/calendar");
    await expect(page.getByTestId("calendar-week")).toHaveCount(0);
  });

  test("Risk: the room left as figures with meters and their words", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/risk");
    const room = page.getByTestId("room");
    await expect(room.getByRole("meter", { name: "Positions held" })).toHaveAttribute("aria-valuetext", /^Positions held at the broker: \d+; the limit is 2$/);
    await expect(room.getByRole("meter", { name: "Gross exposure" })).toHaveAttribute("aria-valuetext", /against a limit of US\$120\.00/);
    expect(await scan(page)).toEqual([]);
  });

  test("Risk: a total that is not known draws no bar, never an empty one", async ({ page, scenario }) => {
    await scenario("armed_snapshots_down");
    await page.goto("/risk");
    const room = page.getByTestId("room");
    await expect(room.getByText("Not known", { exact: true })).toHaveCount(2);
    await expect(room).toContainText("The broker's count was not sent, or could not be read.");
    await expect(room.getByRole("meter", { name: "Positions held" })).toHaveCount(0);
    // One account row that could not be read: the engines' total is not known, and the broker's count still is.
    await scenario("bad_account_row");
    await page.goto("/risk");
    await expect(room.getByText("Not known", { exact: true })).toHaveCount(1);
    await expect(room).toContainText("Positions held at the broker: 1; the limit is 2");
  });

  test("Risk: a zero cap with positions held says 'Over the limit' in words, with no bar to show it", async ({ page, scenario }) => {
    await scenario("zero_caps");
    await page.goto("/risk");
    const room = page.getByTestId("room");
    await expect(room.getByText("Over the limit")).toHaveCount(2);
    for (const b of await room.getByText("Over the limit").all()) await expect(b).toBeVisible();
    expect(await scan(page)).toEqual([]);
  });

  test("Risk: dollars made or lost on closed trades, beside the day and week limits, with no bar and what is left out", async ({ page, scenario }) => {
    await scenario("closed_today");
    await page.goto("/risk");
    const card = page.getByTestId("realised");
    await expect(card.getByTestId("realised-today")).toContainText("Lost US$17.75");
    await expect(card.getByTestId("realised-today")).toContainText("2 trades closed");
    await expect(card.getByTestId("realised-today")).toContainText("Day limit: US$15.00");
    await expect(card.getByTestId("realised-today").getByText("Closed trades alone have lost the day limit or more")).toBeVisible();
    await expect(card.getByTestId("realised-week")).toContainText("Week limit: US$30.00");
    await expect(card.getByRole("meter")).toHaveCount(0);
    await expect(card.getByTestId("realised-incomplete")).toContainText("1 trade is still open");
    await expect(card.getByTestId("realised-incomplete")).toContainText("1 row of the answer could not be read");
    await expect(card.getByTestId("realised-note")).toContainText("not the figures execution stops entries on");
    expect(await card.innerText()).not.toMatch(/AAA|SPY/);
    expect(await scan(page)).toEqual([]);
  });

  test("Risk: with no trade closed today the figure says so, and never reads as room left", async ({ page }) => {
    await page.goto("/risk");
    const card = page.getByTestId("realised");
    await expect(card.getByTestId("realised-today")).toContainText("No trade closed");
    await expect(card.getByRole("meter")).toHaveCount(0);
    await expect(card.getByTestId("realised-note")).toBeVisible();
  });

  test("Risk: not armed, the closed trades are still summed and no limit is shown", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/risk");
    await expect(page.getByTestId("realised")).toBeVisible();
    await expect(page.getByTestId("realised").getByText(/Day limit:/)).toHaveCount(0);
  });

  test("Risk: an old control document's limits beside the closed trades are said to be late", async ({ page, scenario }) => {
    await scenario("control_old");
    await page.goto("/risk");
    await expect(page.getByTestId("realised").getByTestId("realised-limits-late")).toContainText("these limits may no longer hold");
  });

  test("Risk: fresh limits beside the closed trades carry no late note", async ({ page }) => {
    await page.goto("/risk");
    await expect(page.getByTestId("realised-today")).toContainText("Day limit: US$15.00");
    await expect(page.getByTestId("realised-limits-late")).toHaveCount(0);
  });

  test("Risk: when the trades cannot be read, only that card says unknown and the limits stay", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/risk");
    await expect(page.getByTestId("realised").getByTestId("read-failed")).toBeVisible();
  });

  test("Risk: within its limits, nothing says 'Over the limit'", async ({ page }) => {
    await page.goto("/risk");
    await expect(page.getByTestId("room")).toBeVisible();
    await expect(page.getByTestId("room").getByText("Over the limit")).toHaveCount(0);
  });
});
