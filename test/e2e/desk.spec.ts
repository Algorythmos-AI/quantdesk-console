import { emit, expect, mockLog, newYorkMorning, scan, test } from "./fixtures";

test.describe("today: #707 safety tiles", () => {
  test("reads all clear only from fresh, known sources", async ({ page }) => {
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await expect(page.getByTestId("tile-kill-root")).toContainText("Off");
    await expect(page.getByTestId("tile-arm-live-main")).toContainText("Armed");
  });
  test("is not all clear when a snapshot is stale", async ({ page, scenario }) => {
    await scenario("stale");
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
    await expect(page.getByTestId("tile-latch-gap_hunter")).toContainText("Clear, but late");
  });
  test("shows a latch as on", async ({ page, scenario }) => {
    await scenario("latched");
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "on");
    await expect(page.getByTestId("tile-latch-gap_hunter")).toContainText("Latched");
  });
  test("draws a down api as unknown, never as clear, and the page still answers", async ({ page, scenario }) => {
    await scenario("down");
    const res = await page.goto("/today");
    expect(res?.status()).toBe(200);
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "unknown");
    await expect(page.getByTestId("read-failed").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeVisible(); // a kill never waits on a read
  });
});

test.describe("live: protected at broker, budgets, reconcile, SLOs", () => {
  test("says each position is protected at the broker", async ({ page }) => {
    await page.goto("/live");
    await expect(page.getByTestId("position-row").first()).toContainText("Protected");
    await expect(page.getByTestId("engine-gap_hunter")).toContainText("Order acknowledged");
    await expect(page.getByText("Live account check").first()).toBeVisible();
  });
  test("says a position with no stop is not protected", async ({ page, scenario }) => {
    await scenario("unprotected");
    await page.goto("/live");
    await expect(page.getByTestId("position-row").first()).toContainText("Not protected");
    await page.goto("/gap-hunter");
    await expect(page.getByTestId("now-state")).toContainText("Position without a stop");
  });
  test("never calls a position protected from a late snapshot", async ({ page, scenario }) => {
    await scenario("stale");
    await page.goto("/live");
    await expect(page.getByTestId("position-row").first()).toContainText("Unknown, snapshot late");
  });
});

test.describe("engine pages: #642 now-state, #631 progress strip", () => {
  test("show now, the day, the ladder and the progress strip", async ({ page }) => {
    await page.goto("/gap-hunter");
    await expect(page.getByTestId("now-state")).toContainText("In a trade");
    await expect(page.getByTestId("timeline")).toContainText("Protected at the broker");
    await expect(page.getByTestId("ladder")).toContainText("+2R");
    await expect(page.getByTestId("progress-strip")).toContainText("4 of 10 clean sessions");
    await page.goto("/options");
    await expect(page.getByTestId("now-state")).toContainText("Armed, flat");
  });
  test("#727 skip and count rows that do not fit their contract", async ({ page, scenario }) => {
    await scenario("bad_rows");
    await page.goto("/options");
    // The broken snapshot row is an account of the engine: counted and said as not known on the Now card, never dropped.
    await expect(page.getByTestId("now-state").getByTestId("accounts-skipped-options_clone")).toContainText("1 account row");
  });
});

test.describe("trades: #708 R curve and R bars", () => {
  test("draws booked trades only, with no symbol", async ({ page }) => {
    await page.goto("/trades");
    await expect(page.getByTestId("curve-summary")).toContainText("5 booked trades");
    await expect(page.getByTestId("trade-counts")).toContainText("1 still open");
    await expect(page.getByTestId("r-curve")).toBeVisible();
    await expect(page.getByTestId("r-bars")).toBeVisible();
    expect(await page.locator("svg").first().innerHTML()).not.toMatch(/AAA/);
  });
  test("lists every booked trade in the blotter, newest first, in dollars and R, with its symbol, and the charts name none", async ({ page, scenario }) => {
    await scenario("closed_today");
    await page.goto("/trades");
    const rows = page.getByTestId("blotter-row");
    await expect(rows).toHaveCount(7);
    await expect(rows.nth(0).getByRole("rowheader")).toHaveText("AAA");
    await expect(rows.nth(1).getByRole("rowheader")).toHaveText("SPY");
    await expect(rows.nth(0)).toContainText("Gap Hunter");
    await expect(rows.nth(0)).toContainText("Stock");
    await expect(rows.nth(0)).toContainText("Long");
    await expect(rows.nth(0)).toContainText("Won");
    await expect(rows.nth(0)).toContainText("+US$2.25");
    await expect(rows.nth(0)).toContainText("+1.50R");
    await expect(rows.nth(1)).toContainText("Option");
    await expect(rows.nth(1)).toContainText("Lost");
    await expect(rows.nth(1)).toContainText("−US$20.00");
    await expect(page.getByTestId("trade-counts")).toContainText("1 row of the answer could not be read");
    for (const id of ["r-curve", "r-bars"]) expect(await page.getByTestId(id).first().evaluate((n) => n.outerHTML)).not.toMatch(/\bAAA\b|\bSPY\b/);
    expect(await scan(page)).toEqual([]);
  });
  test("draws nothing under two trades", async ({ page, scenario }) => {
    await scenario("few_trades");
    await page.goto("/trades");
    await expect(page.getByTestId("r-curve")).toHaveCount(0);
    await expect(page.getByTestId("not-reported")).toBeVisible();
  });
});

test.describe("options: the clone's focus and its edition", () => {
  test("shows the focus names with the edition's numbers beside them", async ({ page }) => {
    await page.goto("/options");
    const rows = page.getByTestId("focus-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("AAA");
    await expect(rows.first()).toContainText("breakout");
    await expect(rows.first()).toContainText("10.60");
    await expect(rows.first()).toContainText("PDH 11.00");
    await expect(page.getByTestId("focus")).toContainText("Today's session");
  });
  test("says when the edition for the session is not there", async ({ page, scenario }) => {
    await scenario("no_edition");
    await page.goto("/options");
    await expect(page.getByTestId("focus")).toContainText("From another session");
    await expect(page.getByTestId("focus").getByTestId("not-reported")).toContainText("no edition for this session");
  });
});

test.describe("reports and operations", () => {
  test("TCA and drift show the newest session's figures", async ({ page }) => {
    await page.goto("/tca");
    await expect(page.getByTestId("report-gap_hunter")).toContainText("slippage arrival bps");
    await expect(page.getByTestId("report-gap_hunter")).not.toContainText("transitions");
    await page.goto("/drift");
    await expect(page.getByTestId("report-gap_hunter")).toContainText("agreement rate");
    await page.goto("/research");
    await expect(page.getByText("Replay parity: Gap Hunter")).toBeVisible();
    await expect(page.getByText("Evidence gates: Gap Hunter")).toBeVisible();
    await expect(page.getByText("P&L attribution: Gap Hunter")).toBeVisible();
  });
  test("operations shows each app and the audit chain; host says what is not reported", async ({ page }) => {
    await page.goto("/operations");
    await expect(page.getByTestId("app-execution")).toContainText("OK");
    await expect(page.getByText("Intact")).toBeVisible();
    await expect(page.getByTestId("api-ready")).toContainText("Ready");
    await page.goto("/host");
    await expect(page.getByTestId("check-market-data-entitlement")).toContainText("OK");
    // Reconcile is one of execution's checks: Host names it, so a failing one is never invisible (rule 7).
    await expect(page.getByTestId("check-execution-reconcile")).toContainText("OK");
  });
});

test.describe("owner controls: kill 1/2/3, disarm, arm with step-up", () => {
  test("kill 1 is audited and shown, and carries no machine key to the api", async ({ page }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
    const posts = (await mockLog()).filter((l) => l.method === "POST");
    expect(posts.length).toBeGreaterThan(0);
    for (const p of posts) {
      expect(p.headers["cf-access-jwt-assertion"]).toBe("e2e.access.token");
      expect(p.headers["x-qd-signature"]).toBeUndefined();
      expect(p.headers["x-qd-key-id"]).toBeUndefined();
    }
    // The page redraws by itself after the result (no reload): the root kill reaches every engine's tile.
    await expect(page.getByTestId("tile-kill-root")).toContainText("On, state 1");
    await expect(page.getByTestId("tile-kill-gap_hunter")).toContainText("On, state 1");
    await expect(page.getByTestId("tile-kill-options_clone")).toContainText("On, state 1");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "on");
    // The kill is said at the top of every page, with the age of the read behind it: also where no switch is drawn.
    const banner = page.getByTestId("desk-banner");
    await expect(banner).toHaveAttribute("data-state", "kill");
    for (const path of ["/options", "/risk", "/gap-hunter"]) {
      await page.goto(path);
      await expect(banner).toHaveAttribute("data-state", "kill");
      await expect(banner).toContainText("Kill 1 on every engine");
      await expect(banner).toContainText(/read (just now|\d+ s ago)/);
    }
  });
  test("a kill is sent and answered while a disarm is still on its way, and each answer is shown", async ({ page }) => {
    await page.goto("/live");
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/api/control/disarm", async (r) => {
      await held;
      await r.continue();
    });
    await page.getByRole("button", { name: "Disarm" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Account").selectOption("live-main");
    await dlg.getByRole("button", { name: "Disarm" }).click();
    const result = page.getByTestId("control-result");
    await expect(result).toContainText("Sending: Disarm");
    // Leaving the page while a call is out could cancel it: the browser is told to ask first, and not once every answer is in.
    const asksBeforeLeaving = () =>
      page.evaluate(() => {
        const e = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(e);
        return e.defaultPrevented;
      });
    expect(await asksBeforeLeaving()).toBe(true);
    // The disarm has no answer yet. Every kill is still offered, and this one goes out now.
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await page.getByRole("button", { name: "Set kill 3" }).click();
    await expect(result).toContainText("Done and audited");
    await expect(result).toContainText("Kill 3, every engine");
    await expect(result).toContainText("Sending: Disarm");
    const sent = (await mockLog()).filter((l) => l.method === "POST");
    expect(sent.map((l) => l.path)).toEqual(["/control/kill"]);
    expect(JSON.parse(sent[0]!.body)).toEqual({ scope: "root", state: 3, reason_code: "OWNER" });
    // While it is out, a second call of the other kind is not sent, and the dialog says why; a kill is.
    await page.getByRole("button", { name: "Clear kill…" }).click();
    await expect(page.getByTestId("call-out")).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Clear the kill" })).toBeDisabled();
    await dlg.getByRole("button", { name: "Cancel" }).click();
    release();
    await expect(result).toContainText("Disarmed and audited");
    await expect(result).toContainText("Done and audited"); // the kill's answer is not taken away by the disarm's
    expect(await asksBeforeLeaving()).toBe(false);
  });
  test("a kill sent while a clear is on its way says the clear may have taken it off, on both lines, and the kill's line stays", async ({ page }) => {
    await page.goto("/live");
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/api/control/kill_clear", async (r) => {
      await held;
      await r.continue();
    });
    const dlg = page.getByRole("dialog");
    const result = page.getByTestId("control-result");
    await page.getByRole("button", { name: "Clear kill…" }).click();
    await dlg.getByLabel(/Reason code/).fill("DRILL_OVER");
    await dlg.getByLabel(/step-up code/).fill("246810");
    await dlg.getByRole("button", { name: "Clear the kill" }).click();
    await expect(result).toContainText("Sending: Clear kill");
    await expect(page.getByTestId("clear-race")).toHaveCount(0);
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await page.getByRole("button", { name: "Set kill 3" }).click();
    // Both lines say it: the order the api takes them in is not known here.
    await expect(page.getByTestId("clear-race")).toHaveCount(2);
    await expect(page.getByTestId("clear-race").first()).toContainText("check the kill line");
    await expect(result).toContainText("Done and audited");
    // The page is drawn again with the kill's answer: the top line shows the kill while the clear is still out.
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "kill", { timeout: 15_000 });
    release();
    await expect(result).not.toContainText("Sending");
    // The clear came second here and named what its dialog had shown: this kill was not there then, so it stays on.
    await expect(result).toContainText("Not cleared: look again");
    await expect(result).toContainText("In force now: kill 3");
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "kill", { timeout: 15_000 });
    await expect(page.getByTestId("clear-race")).toHaveCount(2);
    // A later call does not take the warned kill's line away.
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(result).toContainText("Kill 1, every engine");
    await expect(result).toContainText("Kill 3, every engine");
    // The owner has read it and dismisses it: only that line goes.
    await result.getByRole("button", { name: "Dismiss: Kill 3, every engine" }).click();
    await expect(result).not.toContainText("Kill 3, every engine");
    await expect(result).toContainText("Kill 1, every engine");
    await expect(page.getByTestId("clear-race")).toHaveCount(0);
  });
  test("an answer that is not the api's is outcome unknown, even with a success status; a kill's unknown line stays until that kill is answered", async ({ page }) => {
    await page.goto("/live");
    await page.route("**/api/control/kill", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<html>Just a moment…</html>" }));
    await page.getByRole("button", { name: /^Kill 2/ }).click();
    await page.getByRole("button", { name: "Set kill 2" }).click();
    const result = page.getByTestId("control-result");
    await expect(result).toContainText("Outcome unknown");
    await expect(result).not.toContainText("Took effect");
    await page.unroute("**/api/control/kill");
    // Another call is sent and answered: the unknown kill is still on screen.
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(result).toContainText("Kill 1, every engine: Recorded");
    await expect(result).toContainText("Outcome unknown");
    await expect(result).toContainText("Kill 2, every engine");
    // The same kill sent again and answered replaces its line.
    await page.getByRole("button", { name: /^Kill 2/ }).click();
    await page.getByRole("button", { name: "Set kill 2" }).click();
    await expect(result).toContainText("Kill 2, every engine: Recorded");
    await expect(result).not.toContainText("Outcome unknown");
  });
  test("a control call with no answer in time ends as outcome unknown, in words, and the next one can be sent", async ({ page }) => {
    await page.clock.install();
    await page.goto("/live");
    await page.route("**/api/control/kill", () => undefined); // never answered
    await page.getByRole("button", { name: /^Kill 2/ }).click();
    await page.getByRole("button", { name: "Set kill 2" }).click();
    const result = page.getByTestId("control-result");
    await expect(result).toContainText("Sending: Kill 2, every engine");
    await page.clock.fastForward(21_000);
    await expect(result).toContainText("Outcome unknown");
    await expect(result).toContainText("check the audit log");
    await page.unroute("**/api/control/kill");
    await page.getByRole("button", { name: /^Kill 2/ }).click();
    await page.getByRole("button", { name: "Set kill 2" }).click();
    await expect(result).toContainText("Done and audited");
  });
  test("no account is picked for the owner: a disarm is not sent until one is picked, and the dialog says so", async ({ page }) => {
    await page.goto("/live");
    await expect(page.getByTestId("tile-arm-live-main")).toBeVisible();
    await page.getByRole("button", { name: "Disarm" }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByLabel("Account")).toHaveValue("");
    await expect(page.getByTestId("pick-account")).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Disarm" })).toBeDisabled();
    expect((await mockLog()).filter((l) => l.method === "POST")).toHaveLength(0);
    await dlg.getByLabel("Account").selectOption("live-main");
    await expect(page.getByTestId("pick-account")).toHaveCount(0);
    await expect(dlg.getByRole("button", { name: "Disarm" })).toBeEnabled();
    // Closed with Escape and opened again: the pick is gone with the dialog, as after Cancel or a send.
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    await page.getByRole("button", { name: "Disarm" }).click();
    await expect(dlg.getByLabel("Account")).toHaveValue("");
    await expect(dlg.getByRole("button", { name: "Disarm" })).toBeDisabled();
    expect((await mockLog()).filter((l) => l.method === "POST")).toHaveLength(0);
  });
  test("a kill never goes to a scope the dialog does not show: it opens on every engine, and an engine that left the list is not sent", async ({ page, scenario }) => {
    await page.goto("/live");
    await expect(page.getByTestId("tile-kill-gap_hunter")).toBeVisible();
    const dlg = page.getByRole("dialog");
    // A clear on one engine only.
    await page.getByRole("button", { name: "Clear kill…" }).click();
    await dlg.getByLabel("Clear the kill on").selectOption("gap_hunter");
    await dlg.getByLabel(/Reason code/).fill("DRILL_OVER");
    await dlg.getByLabel(/step-up code/).fill("246810");
    await dlg.getByRole("button", { name: "Clear the kill" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Clear kill");
    await expect(page.getByTestId("control-result")).not.toContainText("Sending");
    // The next kill does not open on that engine: it opens on every engine, and that is what is sent.
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await expect(dlg.getByLabel("Applies to")).toHaveValue("root");
    await dlg.getByLabel("Applies to").selectOption("gap_hunter");
    // The engine leaves the list while the dialog is open. The dialog does not show "every engine" for it, says
    // it is no longer listed, and sends nothing for it.
    await scenario("first_live");
    await expect(page.getByTestId("gone-scope")).toBeVisible({ timeout: 20_000 });
    await expect(dlg.getByLabel("Applies to")).toHaveValue("gap_hunter");
    await expect(dlg.getByRole("button", { name: "Set kill 3" })).toBeDisabled();
    expect((await mockLog()).filter((l) => l.path === "/control/kill")).toHaveLength(0);
    // Every engine can always be picked, and is sent as that.
    await dlg.getByLabel("Applies to").selectOption("root");
    await expect(page.getByTestId("gone-scope")).toHaveCount(0);
    await dlg.getByRole("button", { name: "Set kill 3" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Kill 3, every engine");
    const kills = (await mockLog()).filter((l) => l.path === "/control/kill");
    expect(kills).toHaveLength(1);
    expect(JSON.parse(kills[0]!.body)).toEqual({ scope: "root", state: 3, reason_code: "OWNER" });
  });
  test("a kill that took effect but was not audited says so", async ({ page, scenario }) => {
    await scenario("kill_unaudited");
    await page.goto("/today");
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await page.getByRole("button", { name: "Set kill 3" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Took effect, not audited");
  });
  test("disarm names the account even when the list arrived after the page first drew", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/live");
    // No account is known: the dialog says so and cannot send a call that names none.
    await page.getByRole("button", { name: "Disarm" }).click();
    await expect(page.getByTestId("no-account")).toBeVisible();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Disarm" })).toBeDisabled();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    // The top of the page does not say "not armed" on a read that failed: it says the state is not known.
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "unknown");
    await expect(page.getByTestId("desk-banner")).toContainText("not known");
    // The api comes back; the page redraws by itself (no reload) and the bar uses the list it now has.
    await scenario("default");
    await expect(page.getByTestId("tile-arm-live-main")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "armed");
    await page.getByRole("button", { name: "Disarm" }).click();
    await page.getByRole("dialog").getByLabel("Account").selectOption("live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Disarm" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Disarmed and audited");
    const posts = (await mockLog()).filter((l) => l.path === "/control/disarm");
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0]!.body)).toEqual({ account_ref: "live-main" });
  });
  test("arming has no default dollar figure, shows the figures, and needs the step-up code", async ({ page }) => {
    await newYorkMorning(page);
    await page.goto("/live");
    await page.getByRole("button", { name: "Disarm" }).click();
    await page.getByRole("dialog").getByLabel("Account").selectOption("live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Disarm" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Disarmed and audited");
    await expect(page.getByTestId("tile-arm-live-main")).toContainText("Not armed"); // redrawn, no reload
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "idle");

    const dlg = page.getByRole("dialog");
    // A step-up code typed for clearing a kill is that dialog's alone: arming never finds it filled in.
    await page.getByRole("button", { name: "Clear kill…" }).click();
    await dlg.getByLabel(/step-up code/).fill("135790");
    await dlg.getByRole("button", { name: "Cancel" }).click();
    // Nor is it kept for the next clear: a one-time code goes with its dialog.
    await page.getByRole("button", { name: "Clear kill…" }).click();
    await expect(dlg.getByLabel(/step-up code/)).toHaveValue("");
    await dlg.getByLabel(/step-up code/).fill("135790");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Clear kill…" }).click();
    await expect(dlg.getByLabel(/step-up code/)).toHaveValue("");
    await dlg.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Arm…", exact: true }).click();
    for (const input of await dlg.locator("input[inputmode]").all()) await expect(input).toHaveValue("");
    await expect(dlg.getByLabel("Account")).toHaveValue("");
    await dlg.getByLabel("Account").selectOption("live-main");
    await dlg.getByLabel("Budget, gap hunter (US$)").fill("50");
    await dlg.getByLabel("Budget, options clone (US$)").fill("70");
    await dlg.getByLabel("Most it may lose on one trade (US$)").fill("5");
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("15");
    await dlg.getByLabel("Most it may lose in a week (US$)").fill("30");
    await dlg.getByLabel("Most positions at once").fill("2");
    await dlg.getByLabel("Most gross exposure (US$)").fill("120");
    await dlg.getByLabel("Armed for (hours)").fill("4");
    await dlg.getByRole("button", { name: "Review" }).click();
    await expect(page.getByTestId("arm-review")).toContainText("US$50.00");
    await expect(page.getByTestId("arm-review")).toContainText("Total budgets: US$120.00");
    await expect(dlg.getByLabel(/step-up code/)).toHaveValue("");
    await dlg.getByLabel(/step-up code/).fill("000000");
    await dlg.getByRole("button", { name: "Arm with these limits" }).click();
    await expect(page.getByTestId("control-result")).toContainText("STEP_UP_INVALID");
    await expect(page.getByTestId("control-result")).toContainText("Nothing changed");

    await page.getByRole("button", { name: "Arm…", exact: true }).click();
    await expect(dlg.getByLabel("Account")).toHaveValue(""); // the pick is not kept from the call before
    await dlg.getByLabel("Account").selectOption("live-main");
    await dlg.getByLabel("Budget, gap hunter (US$)").fill("50");
    await dlg.getByLabel("Budget, options clone (US$)").fill("70");
    await dlg.getByLabel("Most it may lose on one trade (US$)").fill("5");
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("15");
    await dlg.getByLabel("Most it may lose in a week (US$)").fill("30");
    await dlg.getByLabel("Most positions at once").fill("2");
    await dlg.getByLabel("Most gross exposure (US$)").fill("120");
    await dlg.getByLabel("Armed for (hours)").fill("4");
    await dlg.getByRole("button", { name: "Review" }).click();
    await expect(dlg.getByLabel(/step-up code/)).toHaveValue(""); // the refused arm's code went with its dialog
    await dlg.getByLabel(/step-up code/).fill("246810");
    await dlg.getByRole("button", { name: "Arm with these limits" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Armed and audited");
    await expect(page.getByTestId("tile-arm-live-main")).toContainText("Armed");
  });
});

test.describe("a page that stops being current never reads all clear", () => {
  test("the page redraws by itself: a switch that turns on is shown without navigating", async ({ page, scenario }) => {
    await page.clock.install();
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await scenario("latched");
    await page.clock.runFor(11_000);
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "on");
  });
  test("an event from the stream redraws the page", async ({ page, scenario }) => {
    await page.goto("/today");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await scenario("stale");
    await emit();
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
  });
  test("when redraws stop, the panel says it is not current and a banner says to reload", async ({ page }) => {
    await page.clock.install();
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await page.route(/_rsc=/, () => undefined); // the redraw requests never answer: the console is gone
    await page.clock.runFor(45_000);
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "not_current");
    await expect(page.getByTestId("not-current")).toBeVisible();
  });
  test("a flag with no stop id is unknown, not protected", async ({ page, scenario }) => {
    await scenario("flag_no_stop_id");
    await page.goto("/live");
    await expect(page.getByTestId("position-row").first()).toContainText("Unknown, no stop id");
  });
});
