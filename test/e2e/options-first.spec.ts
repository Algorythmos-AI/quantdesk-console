import { expect, mockLog, PAGES, scan, test } from "./fixtures";

// The options-first desk: the clone is the first engine, Gap Hunter is next phase, and every empty state says what is
// missing, who sends it and which phase delivers it. "first_live" is the desk as production showed it on 2026-12-05.

test("the nav puts Options straight after Today, and labels Gap Hunter as next phase", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Sections" });
  await expect(nav.getByTestId("nav-sections").getByRole("link")).toHaveText(["Desk", "Risk", "Review", "System", "Gap Hunternext phase"]);
  await expect(nav.getByTestId("nav-pages").getByRole("link")).toHaveText(["Morning", "Today", "Options", "Live", "Switch"]);
  await expect(nav.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
});

test.describe("first live day: nothing sent yet", () => {
  test("Today names the missing source and phase, and is never all clear", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/");
    await expect(page.getByTestId("safety-panel")).not.toHaveAttribute("data-overall", "clear");
    await expect(page.getByTestId("health-reasons")).toContainText("execution: has never reported");
    await expect(page.getByTestId("health-reasons")).toContainText("when execution is deployed and running");
    await expect(page.getByTestId("health-reasons")).toContainText("market-data: degraded (CALENDAR_UNREACHABLE, TAPE_ROWS_DROPPED)");
    await expect(page.getByTestId("today-options")).toContainText("No snapshot yet");
    await expect(page.getByTestId("tile-latch-options_clone")).toContainText("No snapshot yet");
    await expect(page.getByTestId("safety-panel")).toContainText("none sent yet");
    await page.getByTestId("today-readiness").getByRole("link").click();
    await expect(page).toHaveURL(/\/readiness$/);
  });
  test("Options says what has not arrived and from whom, and invents nothing", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/options");
    await expect(page.getByTestId("now-state")).toContainText("No snapshot yet");
    await expect(page.getByTestId("now-state").getByTestId("not-reported")).toContainText("Sent by execution");
    await expect(page.getByTestId("now-state").getByTestId("not-reported")).toContainText("Last arrival: never");
    await expect(page.getByTestId("fact-entries-off")).toContainText("Not in snapshot");
    await expect(page.getByTestId("fact-arming")).toContainText("Not armed");
    await expect(page.getByTestId("focus")).toContainText("cloud routines");
    await expect(page.getByTestId("focus")).toContainText("09:25 New York");
    await expect(page.getByTestId("focus")).not.toContainText("api key");
    await expect(page.getByTestId("fills")).toContainText("quantdesk-research");
    await expect(page.getByTestId("expiry-banner")).toHaveCount(0);
  });
  test("Gap Hunter is calm while nothing is expected from it", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/gap-hunter");
    await expect(page.getByTestId("next-phase")).toContainText("Not deployed in this phase");
    await expect(page.locator("main [data-tone=bad], main [data-tone=warn]")).toHaveCount(0);
  });
  test("Live explains US$500 and that no limit is set yet", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/live");
    await expect(page.getByTestId("capital-note")).toContainText("US$1.25 or less");
    await expect(page.getByTestId("limits-live-main")).toContainText("No arming record yet");
  });
  for (const path of PAGES) {
    test(`${path} passes the phone accessibility scan with nothing sent`, async ({ page, scenario, isMobile }) => {
      test.skip(!isMobile, "phone project only");
      await scenario("first_live");
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      expect(await scan(page)).toEqual([]);
    });
  }
});

test.describe("options desk with a contract held on its expiry day", () => {
  test("shows the expiry rules, the protected position, its stop, risk and time in trade", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    const banner = page.getByTestId("expiry-banner");
    for (const t of ["14:30", "14:45", "14:55"]) await expect(banner).toContainText(t);
    const row = page.getByTestId("option-position-row");
    await expect(row).toContainText("Protected");
    await expect(row).toContainText("0.80");
    await expect(row).toContainText("US$30.00");
    // Time in trade, the fifth figure of the row: minutes, or seconds in the first minute after New York midnight,
    // when the fixture's "30 minutes ago, still today" (`todayMs`) is one second into the day.
    const inTrade = row.locator("td").nth(4);
    await expect(inTrade).toContainText(/[0-9]+ (min|s)/);
    await expect(inTrade).not.toContainText("entry fill not found");
    await expect(row.getByTestId("mark")).toContainText("1.40");
    await expect(row.getByTestId("open-pnl")).toContainText("+US$30.00");
    await expect(row.getByTestId("r-now")).toContainText("+1.00 R");
  });
  test("lists execution's own entries-off pause and the api's day count", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    await expect(page.getByTestId("fact-entries-off")).toContainText("ENTITLEMENT_LOST");
    await expect(page.getByTestId("fact-candidates")).toContainText("Not in snapshot");
    await expect(page.getByTestId("decisions-source")).toContainText("The api counts 1 intent, 1 sent to the broker and 0 refused today.");
  });
  test("Today's safety verdict is never all clear while that pause holds entries", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/");
    const panel = page.getByTestId("safety-panel");
    await expect(panel).toHaveAttribute("data-overall", /^held/);
    await expect(panel.locator("[data-verdict]")).not.toHaveText("All clear");
    await expect(panel.getByTestId("tile-latch-options_clone")).toContainText("Entries held");
    await expect(panel.getByTestId("tile-latch-options_clone")).toContainText("ENTITLEMENT_LOST");
  });
  test("says a refusal in words and lists the day's fills", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    await expect(page.getByTestId("refusals")).toContainText("SIZE_ZERO");
    await expect(page.getByTestId("refusals")).toContainText("US$1.25 or less");
    await expect(page.getByTestId("fill-row").last()).toContainText("entry");
  });
  test("the now line says the clone is in a trade, all protected", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    await expect(page.getByTestId("now-state")).toContainText("In a trade");
  });
});

test.describe("readiness", () => {
  test("draws the committed checklist and says so while the api has none", async ({ page }) => {
    await page.goto("/readiness");
    await expect(page.getByTestId("readiness-source")).toContainText("committed copy");
    await expect(page.getByTestId("item-restore_test")).toContainText("Partly shown");
    await expect(page.getByTestId("item-options_level_2")).toContainText("Done");
    await expect(page.getByTestId("item-dollar_limits")).toContainText("Partly shown");
    await expect(page.getByTestId("phase-P7")).toContainText("Next phase");
  });
  test("prefers the api's checklist when it serves one", async ({ page, scenario }) => {
    await scenario("readiness_api");
    await page.goto("/readiness");
    await expect(page.getByTestId("readiness-source")).toContainText("From the api, as of 2026-12-06");
  });
});

test("Live shows the four dollar limits of the arming record", async ({ page }) => {
  await page.goto("/live");
  const l = page.getByTestId("dollar-limits");
  for (const v of ["US$5.00", "US$15.00", "US$30.00", "US$120.00"]) await expect(l).toContainText(v);
});

test.describe("owner controls: clear a kill, close a delivery", () => {
  test("a kill set from the phone can be cleared from the phone, with a reason, and is audited", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("tile-kill-root")).toContainText("On, state 1");
    await page.getByRole("button", { name: "Clear kill…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel(/Reason code/).fill("DRILL_OVER");
    // A wrong code is refused by the api and the kill stays on.
    await dlg.getByLabel(/step-up code/).fill("000000");
    await dlg.getByRole("button", { name: "Clear the kill" }).click();
    await expect(page.getByTestId("control-result")).toContainText("STEP_UP_INVALID");
    await expect(page.getByTestId("tile-kill-root")).toContainText("On, state 1");
    await page.getByRole("button", { name: "Clear kill…" }).click();
    await expect(dlg.getByLabel(/step-up code/)).toHaveValue(""); // a code is never kept for a second try
    await dlg.getByLabel(/step-up code/).fill("246810");
    await dlg.getByRole("button", { name: "Clear the kill" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
    await expect(page.getByTestId("tile-kill-root")).toContainText("Off");
    const posts = (await mockLog()).filter((l) => l.path === "/control/kill_clear");
    expect(posts).toHaveLength(2);
    expect(JSON.parse(posts[1]!.body)).toEqual({ scope: "root", reason_code: "DRILL_OVER", seen: { state: 1, id: expect.stringMatching(/^[0-9a-f]{32}$/) } });
    expect(posts[1]!.headers["x-qd-step-up"]).toBe("246810");
  });
  test("a kill set since the dialog was opened is shown, and nothing is sent until the owner has read it", async ({ page, context }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("tile-kill-root")).toContainText("On, state 1");
    await page.getByRole("button", { name: "Clear kill…" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByTestId("clear-shown")).toContainText("Kill 1, set by owner");
    await dlg.getByLabel(/Reason code/).fill("DRILL_OVER");
    await dlg.getByLabel(/step-up code/).fill("246810");
    // Kill 3 from another page.
    const other = await context.newPage();
    await other.goto("/live");
    await other.getByRole("button", { name: /^Kill 3/ }).click();
    await other.getByRole("button", { name: "Set kill 3" }).click();
    await expect(other.getByTestId("control-result")).toContainText("Done and audited");
    await other.close();
    await expect(dlg.getByTestId("clear-changed")).toContainText("Now: Kill 3", { timeout: 30_000 });
    await expect(dlg.getByTestId("clear-shown")).toContainText("Kill 1");
    await expect(dlg.getByRole("button", { name: "Clear the kill" })).toBeDisabled();
    expect((await mockLog()).filter((l) => l.path === "/control/kill_clear")).toHaveLength(0);
    await dlg.getByRole("button", { name: /show this one/ }).click();
    await expect(dlg.getByTestId("clear-shown")).toContainText("Kill 3");
    await dlg.getByRole("button", { name: "Clear the kill" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
  });
  test("clearing needs a reason code before it is sent", async ({ page }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: "Clear kill…" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Clear the kill" }).click();
    expect((await mockLog()).filter((l) => l.path === "/control/kill_clear")).toHaveLength(0);
  });
  test("closing a delivered position sends the delivery id and quantity, and shows the audit entry", async ({ page }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: "Close delivery…" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel(/Delivery id/).fill("dlv-1");
    await dlg.getByLabel("Quantity to close").fill("100");
    await dlg.getByRole("button", { name: "Close it" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Close asked and audited");
    const posts = (await mockLog()).filter((l) => l.path === "/control/close_delivery");
    expect(JSON.parse(posts[0]!.body)).toEqual({ engine: "execution", symbol_ref: "dlv-1", qty: 100 });
    expect(posts[0]!.headers["x-qd-signature"]).toBeUndefined();
  });
  test("a delivery listed by the api is closed from its own button, by id, with its quantity filled in", async ({ page, scenario }) => {
    await scenario("delivered");
    await page.goto("/live");
    const rows = page.getByTestId("delivery-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("Closed");
    await expect(page.getByTestId("deliveries")).not.toContainText("SPY");
    await rows.nth(0).getByRole("button", { name: /Close delivery dlv-/ }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByLabel("Quantity to close")).toHaveValue("100");
    await dlg.getByRole("button", { name: "Close it" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Close asked and audited");
    const posts = (await mockLog()).filter((l) => l.path === "/control/close_delivery");
    const body = JSON.parse(posts[0]!.body);
    expect(body.symbol_ref).toMatch(/^dlv-\d{8}-0001$/);
    expect(body).toMatchObject({ engine: "execution", qty: 100 });
  });
});

test.describe("risk and calendar", () => {
  test("Risk shows the dollar limits and the room left, and the fixed caps", async ({ page }) => {
    await page.goto("/risk");
    await expect(page.getByTestId("risk-arming").getByTestId("dollar-limits")).toContainText("US$15.00");
    await expect(page.getByTestId("room")).toContainText("Positions held at the broker: 1; the limit is 2");
    await expect(page.getByTestId("room")).toContainText("US$10.50");
    await expect(page.getByTestId("room")).toContainText("US$10.50 against a limit of US$120.00, over 1 position at the broker");
    await expect(page.getByTestId("risk-caps")).toContainText("US$1.25 or less");
  });
  test("Risk says no dollar limit is in force while not armed, and never shows room it cannot count", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/risk");
    await expect(page.getByTestId("risk-arming")).toContainText("Not armed");
    await expect(page.getByTestId("risk-options_clone")).toContainText("Not known");
  });
  test("Calendar shows the expiry-day times for full and half days and market-data's calendar check", async ({ page, scenario }) => {
    await page.goto("/calendar");
    const rules = page.getByTestId("calendar-rules");
    for (const t of ["14:30", "14:45", "14:55", "15:50", "11:30", "11:45", "11:55", "12:50"]) await expect(rules).toContainText(t);
    await expect(page.getByTestId("calendar-check")).toContainText("OK");
    await expect(page.getByTestId("calendar-session")).toContainText(/Open today|Closed today/);
    await expect(page.getByTestId("calendar-day")).toHaveCount(15);
    await scenario("first_live");
    await page.goto("/calendar");
    await expect(page.getByTestId("calendar-check")).toContainText("Degraded");
    await expect(page.getByTestId("calendar-session")).toContainText("market-data has no calendar to give");
    await expect(page.getByTestId("calendar-days")).toHaveCount(0);
  });
  test("Calendar marks a held contract that expires today", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/calendar");
    await expect(page.getByTestId("calendar-expiry")).toContainText("Expires today");
  });
  test("TCA says plainly that research reports have no way to the api yet", async ({ page, scenario }) => {
    await scenario("first_live");
    await page.goto("/tca");
    await expect(page.getByTestId("not-reported")).toContainText("no sender or ingest job exists yet");
  });
});
