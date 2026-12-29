import type { Page } from "@playwright/test";
import { emit, expect, mockLog, test } from "./fixtures";

// Ages that count in the browser, sources that turn late there, figures that rest on an old mark, panels that fail
// alone, and the script policy. The mock api answers every read with the same age, so a number that grows, or a badge
// that changes, between two redraws can only have come from the browser's own count.

/** A mark on the window: it is gone after a reload, and still there after a redraw. */
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { __kept: boolean }).__kept = true));
const kept = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true);

test.describe("ages count in the browser", () => {
  test("a snapshot's age grows without a reload", async ({ page }) => {
    await page.goto("/today");
    const badge = page.getByTestId("today-options").getByTestId("fresh-badge");
    await expect(badge).toContainText(/Fresh · [34] s ago/);
    await mark(page);
    // The api says 3 s on every read: 6 and more is the browser counting.
    await expect(badge).toContainText(/Fresh · [6-9] s ago/, { timeout: 9000 });
    await expect(page.getByTestId("safety-panel")).toContainText(/Options Clone snapshot [6-9] s ago/);
    // The next redraw brings the api's figure again and the count starts over from it: it does not drift upward.
    await expect(badge).toContainText(/Fresh · [34] s ago/, { timeout: 9000 });
    expect(await kept(page)).toBe(true);
  });

  test("a fresh badge turns late when its limit passes, and the safety panel stops saying all clear", async ({ page, scenario }) => {
    await scenario("aging");
    await page.goto("/today");
    const badge = page.getByTestId("today-options").getByTestId("fresh-badge");
    await expect(badge).toHaveAttribute("data-fresh", "fresh");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await mark(page);
    await expect(badge).toHaveAttribute("data-fresh", "late", { timeout: 9000 });
    await expect(badge).toContainText("Late · 1 min ago");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
    await expect(page.getByTestId("tile-latch-options_clone")).toContainText("Clear, but late");
    // The sentence beside the badge was true of the snapshot when it was drawn: it is dimmed and marked, not left as it was.
    await expect(page.getByTestId("today-options").locator('[data-sourced="late"]')).toHaveCount(2);
    await expect(page.getByTestId("today-options").locator('[data-sourced="late"]').first()).toContainText("late: this may no longer hold");
    expect(await kept(page)).toBe(true);
  });

  test("the words drawn from a snapshot are marked late with it, on Options and on Live", async ({ page, scenario }) => {
    await scenario("aging");
    await page.goto("/options");
    await expect(page.getByTestId("fact-entries-off")).toContainText("None");
    await expect(page.getByTestId("now-state").locator('[data-sourced="late"]')).toHaveCount(0);
    await mark(page);
    await expect(page.getByTestId("fact-entries-off").locator('[data-sourced="late"]')).toContainText("late: this may no longer hold", { timeout: 9000 });
    await expect(page.getByTestId("positions").locator('[data-sourced="late"]')).toContainText("Flat");
    // The control state was read a moment ago and is not late yet: its tiles are left as they are.
    await expect(page.getByTestId("fact-kill").locator('[data-sourced="late"]')).toHaveCount(0);
    expect(await kept(page)).toBe(true);
    await page.goto("/live");
    await mark(page);
    await expect(page.getByTestId("engine-options_clone").locator('[data-sourced="late"]').first()).toContainText("late: this may no longer hold", { timeout: 9000 });
    expect(await kept(page)).toBe(true);
  });

  test("a draw the Back button puts back is as old as when it first arrived, not new again", async ({ page }) => {
    await page.goto("/today");
    const badge = page.getByTestId("today-options").getByTestId("fresh-badge");
    await expect(badge).toContainText(/Fresh · [34] s ago/);
    // The System section leads to its first page, Operations.
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "System", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Operations" })).toBeVisible();
    // Back before the first timed refresh (10 s after the load): the browser puts the draw it kept back on screen.
    await page.waitForTimeout(4500);
    await page.goBack();
    // The api said 3 s when that draw was made, about five seconds ago: it reads 7 s or more, never 3 s again.
    const first = (await badge.textContent({ timeout: 3000 })) ?? "";
    expect(first).toMatch(/Fresh · ([7-9]|1\d) s ago/);
  });
});

test.describe("the server's draw and the browser's first draw agree", () => {
  for (const [path, name] of [["/today", "default"], ["/options", "options_trade"], ["/options", "old_mark"], ["/live", "aging"], ["/operations", "default"]] as const) {
    test(`${path} (${name}) takes over with no error in the browser`, async ({ page, scenario }) => {
      const errors: string[] = [];
      page.on("console", (m) => {
        // A browser that has just started asks for a site icon, and the console has none: that is not the page's error.
        if (m.type() === "error" && !m.location().url.endsWith("/favicon.ico")) errors.push(m.text());
      });
      if (name !== "default") await scenario(name);
      await page.goto(path);
      await expect(page.getByTestId("live-link")).toContainText("Live updates on");
      // Long enough for the ages to have counted at least once.
      await page.waitForTimeout(2500);
      expect(errors).toEqual([]);
    });
  }
});

test.describe("the control state's own age", () => {
  test("an old control document is late, never current", async ({ page, scenario }) => {
    await scenario("control_old");
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
    await expect(page.getByTestId("tile-kill-root")).toContainText("Off, but late");
    await expect(page.getByTestId("tile-arm-live-main")).toContainText("Armed, but late");
    await expect(page.getByTestId("safety-panel")).toContainText(/Control state 2 min ago \(late\)/);
  });
  test("Live does not call an old arming record armed: it agrees with the safety card", async ({ page, scenario }) => {
    await scenario("control_old");
    await page.goto("/live");
    await expect(page.getByTestId("tile-arm-live-main")).toContainText("Armed, but late");
    const limits = page.getByTestId("limits-live-main");
    await expect(limits).toContainText("Armed, but late");
    await expect(limits.getByTestId("armed-late")).toContainText("The control state is late: this may no longer hold.");
  });
  test("Live says an old 'not armed' is late too", async ({ page, scenario }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: "Disarm" }).click();
    await page.getByRole("dialog").getByLabel("Account").selectOption("live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Disarm" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Disarmed and audited");
    await scenario("control_old");
    await page.reload();
    await expect(page.getByTestId("tile-arm-live-main")).toContainText("Not armed, but late");
    await expect(page.getByTestId("limits-live-main")).toContainText("Not armed, but late");
  });
  test("Live's Armed turns late in the browser when the control state passes its limit with no new draw", async ({ page }) => {
    await page.clock.install();
    await page.goto("/live");
    const limits = page.getByTestId("limits-live-main");
    await expect(limits).toContainText("Armed");
    await expect(limits.locator('[data-sourced="late"]')).toHaveCount(0);
    await page.route(/_rsc=/, () => undefined);
    await page.clock.runFor(35_000);
    await expect(limits.locator('[data-sourced="late"]')).toContainText("late: this may no longer hold");
  });
  test("a page that stops being redrawn keeps saying a position has no stop, and no longer vouches for the switches", async ({ page, scenario }) => {
    await scenario("unprotected");
    await page.clock.install();
    await page.goto("/today");
    const panel = page.getByTestId("safety-panel");
    await expect(panel).toContainText("Every switch reads off.");
    await page.route(/_rsc=/, () => undefined);
    await page.clock.runFor(35_000);
    await expect(panel).toHaveAttribute("data-overall", "unprotected");
    await expect(panel).not.toContainText("Every switch reads off.");
    await expect(panel).toContainText("The switches are not all clear either");
  });
  test("a control document of this moment is current", async ({ page }) => {
    await page.goto("/today");
    await expect(page.getByTestId("tile-kill-root")).toHaveText(/Off$/);
    await expect(page.getByTestId("safety-panel")).toContainText(/Control state (just now|\d s ago)/);
  });
});

test.describe("open P&L and R on an old mark", () => {
  test("are drawn as current while the mark is", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    const row = page.getByTestId("option-position-row").first();
    await expect(row.getByTestId("open-pnl").locator("[data-mark]")).toHaveAttribute("data-mark", "current");
    await expect(row.getByTestId("r-now").locator("[data-mark]")).toHaveAttribute("data-mark", "current");
    await expect(row).not.toContainText("old mark");
  });
  test("are dimmed and labelled when the mark is older than the limit", async ({ page, scenario }) => {
    await scenario("old_mark");
    await page.goto("/options");
    const row = page.getByTestId("option-position-row").first();
    for (const cell of ["mark", "open-pnl", "r-now"]) {
      await expect(row.getByTestId(cell).locator("[data-mark]")).toHaveAttribute("data-mark", "old");
      await expect(row.getByTestId(cell)).toContainText("old mark");
    }
    await expect(row.getByTestId("open-pnl")).toContainText("+US$30.00");
    await expect(row.getByTestId("mark")).toContainText("5 min ago");
  });
});

test.describe("today's readiness figure names its source", () => {
  test("the committed copy is said to be the committed copy", async ({ page }) => {
    await page.goto("/today");
    await expect(page.getByTestId("today-readiness-source")).toContainText("committed copy");
    await expect(page.getByTestId("today-readiness-source")).toContainText("The api does not serve a checklist yet.");
  });
  test("the api's copy is said to be the api's", async ({ page, scenario }) => {
    await scenario("readiness_api");
    await page.goto("/today");
    await expect(page.getByTestId("today-readiness-source")).toContainText("From the api, as of 2026-12-06");
  });
});

test.describe("one panel's failure stays in that panel", () => {
  // A fault that cannot ship: this test makes `Math.floor` throw, in this browser only, for an age with the fraction
  // the mock api's "pane_fault" scenario gives one service. Only the health pane draws that age.
  const FAULT = "e2e synthetic pane fault 5d1c";
  test("a pane that throws says so in its place, the rest and the owner controls stay, and it draws again when the cause is gone", async ({ page, scenario }) => {
    await page.addInitScript((message) => {
      const w = window as unknown as { __fault?: boolean };
      const floor = Math.floor;
      Math.floor = (x: number) => {
        if (w.__fault === true && x > 7 && x < 4000 && x - floor(x) === 0.03125) throw new Error(message);
        return floor(x);
      };
    }, FAULT);
    const caught: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" && m.text().includes(FAULT)) caught.push(m.text());
    });
    await scenario("pane_fault");
    await page.goto("/today");
    await expect(page.getByTestId("health-reasons")).toContainText("7 s ago");
    await page.evaluate(() => void ((window as unknown as { __fault?: boolean }).__fault = true));
    const pane = page.getByTestId("pane-error");
    await expect(pane).toHaveCount(1);
    await expect(pane).toContainText("Desk health: unknown");
    // Its neighbours, the safety card and the owner controls are untouched, and a kill still goes through.
    await expect(page.getByTestId("today-options")).toBeVisible();
    await expect(page.getByTestId("today-readiness")).toBeVisible();
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "on");
    // The redraw after the kill brought a new draw while the fault was still there: the pane is still unknown, not gone.
    await expect(pane).toHaveCount(1);
    expect(caught.length).toBeGreaterThan(0);
    // The cause goes; the next draw (no reload, no click) draws the pane again.
    await page.evaluate(() => void ((window as unknown as { __fault?: boolean }).__fault = false));
    await expect(pane).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("health-reasons")).toBeVisible();
  });

  test("an arming record that does not fit is an unknown control state on every page that draws it, and nothing throws", async ({ page, scenario }) => {
    await scenario("bad_budget");
    for (const path of ["/live", "/risk", "/today", "/options", "/gap-hunter"]) {
      await page.goto(path);
      await expect(page.getByTestId("pane-pending")).toHaveCount(0);
      await expect(page.getByTestId("pane-error")).toHaveCount(0);
      await expect(page.getByTestId("page-error")).toHaveCount(0);
    }
    await page.goto("/live");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "unknown");
    await expect(page.getByTestId("tile-arm-unknown")).toContainText("Unknown");
    await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeVisible();
    await page.goto("/risk");
    await expect(page.getByTestId("risk-arming").getByTestId("read-failed")).toContainText("did not fit its contract");
  });
});

/** Counts the safety panels in the document at every change to it, from the first byte of the page. */
const countPanels = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __panels: number };
    w.__panels = 0;
    new MutationObserver(() => {
      w.__panels = Math.max(w.__panels, document.querySelectorAll('[data-testid="safety-panel"]').length);
    }).observe(document, { childList: true, subtree: true });
  });
const maxPanels = (page: Page) => page.evaluate(() => (window as unknown as { __panels: number }).__panels);
const noteBlocked = async (page: Page): Promise<string[]> => {
  const blocked: string[] = [];
  page.on("console", (m) => {
    if (/content security policy/i.test(m.text())) blocked.push(m.text());
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => console.error(`content security policy: ${e.violatedDirective} ${e.blockedURI}`));
  });
  return blocked;
};
const reads = async () => (await mockLog()).filter((r) => r.method === "GET").length;

test.describe("a redraw asked for while the first draw is still arriving", () => {
  test("waits for it: the page never holds two copies of the safety panel", async ({ page, scenario }) => {
    await countPanels(page);
    await scenario("stale");
    await page.goto("/today", { waitUntil: "commit" });
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await emit();
    await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
    await page.waitForTimeout(1000);
    expect(await maxPanels(page)).toBe(1);
  });
});

test.describe("an api that answers slowly", () => {
  for (const path of ["/today", "/live", "/options"]) {
    test(`${path}: the frame and the controls come first, each pane arrives after, once, under the script policy`, async ({ page, scenario }) => {
      test.setTimeout(60_000);
      const blocked = await noteBlocked(page);
      await countPanels(page);
      await scenario("slow");
      await page.goto(path, { waitUntil: "commit" });
      // The safety card's frame is there, in words and not as an all-clear, before any read has answered.
      await expect(page.getByTestId("safety-reading")).toContainText("This is not an all-clear");
      await expect(page.getByTestId("pane-pending").first()).toContainText("being read");
      if (path !== "/options") await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeVisible();
      await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear", { timeout: 15_000 });
      await expect(page.locator("[data-pending]")).toHaveCount(0, { timeout: 15_000 });
      await expect(page.getByTestId("pane-error")).toHaveCount(0);
      // A redraw is asked for while the page is whole, and another arrives by the timer: the panes stay, none goes back to "being read".
      await page.evaluate(() => {
        const w = window as unknown as { __pending: number };
        w.__pending = 0;
        new MutationObserver(() => {
          w.__pending = Math.max(w.__pending, document.querySelectorAll("[data-pending]").length);
        }).observe(document, { childList: true, subtree: true });
      });
      // An order event: on a page with live rows a snapshot event is a read of the engine and asks for no redraw.
      await emit(path === "/today" ? "snapshot" : "order");
      await expect(page.getByTestId("live-link")).toHaveAttribute("data-refreshing", "");
      await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "", { timeout: 15_000 });
      expect(await page.evaluate(() => (window as unknown as { __pending: number }).__pending)).toBe(0);
      expect(await maxPanels(page)).toBe(1);
      expect(blocked).toEqual([]);
    });
  }
});

test.describe("an api that does not answer", () => {
  // Looked for inside the page's own frame: a part still on its way from the server is held outside it until it is placed.
  const killOne = async (page: Page) => {
    const kill = page.getByRole("button", { name: /^Kill 1/ });
    await expect(kill).toBeVisible({ timeout: 2000 });
    // The button is in the page before the browser has taken it over; a click in that moment does nothing, so it is tried until the dialog opens.
    await expect(async () => {
      await kill.click({ timeout: 500 });
      await expect(page.getByRole("button", { name: "Set kill 1" })).toBeVisible({ timeout: 300 });
    }).toPass({ timeout: 2000 });
    await page.getByRole("button", { name: "Set kill 1" }).click({ timeout: 2000 });
    await expect(page.getByTestId("control-result")).toContainText("Done and audited", { timeout: 5000 });
  };
  /** A refresh is under way and cannot finish: the state a loaded page is in most of the time once the api stops answering. */
  const hangMidRefresh = async (page: Page, scenario: (name: string) => Promise<void>) => {
    await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await scenario("hang");
    // An order event: on a page with live rows a snapshot event is a read of the engines, and draws the page only if that read shows a change.
    await emit("order");
    await expect(page.getByTestId("live-link")).toHaveAttribute("data-refreshing", "", { timeout: 4000 });
  };
  /** After the api is back: the kill shows, and the timed refresh is still running (a later draw starts and lands). */
  const recovers = async (page: Page, scenario: (name: string) => Promise<void>) => {
    await scenario("default");
    await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "on", { timeout: 45_000 });
    await expect(page.locator("#main").getByTestId("read-failed")).toHaveCount(0, { timeout: 15_000 });
    const link = page.getByTestId("live-link");
    await expect(link).not.toHaveAttribute("data-refreshing", "", { timeout: 15_000 });
    const before = (await mockLog()).filter((r) => r.method === "GET" && r.path === "/control/state").length;
    await expect.poll(async () => (await mockLog()).filter((r) => r.method === "GET" && r.path === "/control/state").length, { timeout: 15_000 }).toBeGreaterThan(before);
    await expect(link).not.toHaveAttribute("data-refreshing", "", { timeout: 15_000 });
    await expect(page.getByTestId("not-current")).toHaveCount(0);
    await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "on");
  };

  test("a refresh is under way when the api stops answering: the kill on the same page still posts, and the refreshes go on after", async ({ page, scenario }) => {
    test.setTimeout(120_000);
    await page.goto("/live");
    await hangMidRefresh(page, scenario);
    await killOne(page);
    expect(await killPosted()).toBe(true);
    await recovers(page, scenario);
  });

  test("a refresh is under way when the api stops answering: a tab click still brings the new page's kill within 2 s, and the refreshes go on after", async ({ page, scenario }) => {
    test.setTimeout(120_000);
    await page.goto("/today");
    await hangMidRefresh(page, scenario);
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Live", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Live" })).toBeVisible({ timeout: 2000 });
    await killOne(page);
    expect(await killPosted()).toBe(true);
    // The card came with the page before: it does not repeat that page's all-clear while this page's read is out.
    await expect(page.locator("#main").getByTestId("safety-panel")).not.toHaveAttribute("data-overall", "clear");
    await recovers(page, scenario);
  });

  const killPosted = async () => (await mockLog()).some((r) => r.method === "POST" && r.path === "/control/kill");

  for (const path of ["/today", "/live"]) {
    test(`${path}, loaded while every read hangs: the kill is there within 2 s, posts while the panes are still being read, and the page recovers`, async ({ page, scenario }) => {
      test.setTimeout(120_000);
      await scenario("hang");
      await page.goto(path, { waitUntil: "commit" });
      await killOne(page);
      // The kill went through while nothing had been read: the panes still say so, and the safety card is no all-clear.
      expect(await page.locator("[data-pending]").count()).toBeGreaterThan(0);
      await expect(page.getByTestId("safety-reading")).toBeVisible();
      expect(await killPosted()).toBe(true);
      // The reads give up (5 s each): every pane then says its read failed, in words. Nothing stays "being read".
      await expect(page.locator("[data-pending]")).toHaveCount(0, { timeout: 30_000 });
      await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "unknown");
      await expect(page.locator("#main").getByTestId("read-failed").first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeVisible();
      // One draw at a time while the api hangs: over 12 s no more reads start than one draw's worth.
      const before = await reads();
      await page.waitForTimeout(12_000);
      expect((await reads()) - before).toBeLessThanOrEqual(12);
      // The api comes back: with no reload the page shows the desk again, the kill included.
      await scenario("default");
      await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "on", { timeout: 45_000 });
      await expect(page.locator("#main").getByTestId("tile-kill-root")).toContainText("On, state 1");
      await expect(page.locator("#main").getByTestId("read-failed")).toHaveCount(0, { timeout: 15_000 });
      await expect(page.getByTestId("not-current")).toHaveCount(0);
    });
  }

  test("a tab clicked while every read hangs: the new page's kill is there within 2 s and posts, and the page recovers", async ({ page, scenario }) => {
    test.setTimeout(120_000);
    await page.goto("/today");
    await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await scenario("hang");
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Live", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Live" })).toBeVisible({ timeout: 2000 });
    await killOne(page);
    expect(await page.locator("[data-pending]").count()).toBeGreaterThan(0);
    expect(await killPosted()).toBe(true);
    await expect(page.locator("[data-pending]")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeVisible();
    await scenario("default");
    await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "on", { timeout: 45_000 });
    await expect(page.locator("#main").getByTestId("engine-options_clone")).toBeVisible();
    await expect(page.locator("#main").getByTestId("read-failed")).toHaveCount(0, { timeout: 15_000 });
  });

  for (const path of ["/options", "/gap-hunter", "/risk"]) {
    test(`${path}, loaded while every read hangs: its frame is there within 2 s, and it recovers`, async ({ page, scenario }) => {
      test.setTimeout(90_000);
      await scenario("hang");
      await page.goto(path, { waitUntil: "commit" });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 2000 });
      await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible({ timeout: 2000 });
      await expect(page.getByTestId("pane-pending").first()).toBeVisible({ timeout: 2000 });
      if (path === "/options") await expect(page.getByTestId("safety-reading")).toContainText("This is not an all-clear");
      await scenario("default");
      await expect(page.locator("[data-pending]")).toHaveCount(0, { timeout: 30_000 });
      await expect(page.locator("#main").getByTestId("read-failed")).toHaveCount(0, { timeout: 45_000 });
      await expect(page.getByTestId("pane-error")).toHaveCount(0);
    });
  }

  test("a page with no owner controls of its own keeps the one it came from until it can be drawn", async ({ page, scenario }) => {
    test.setTimeout(90_000);
    await page.goto("/live");
    await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await scenario("hang");
    // The System section leads to Operations, a page with no owner controls of its own.
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "System", exact: true }).click();
    // Operations waits for its reads; until it arrives the Live page stays, with its kill.
    await killOne(page);
    await scenario("default");
    await expect(page.getByRole("heading", { level: 1, name: "Operations" })).toBeVisible({ timeout: 30_000 });
  });
});

test.describe("a refresh that gets no answer", () => {
  test("is given up on: the header says updates are stalled, and the refreshes resume by themselves", async ({ page }) => {
    test.setTimeout(120_000);
    const controlReads = async () => (await mockLog()).filter((r) => r.method === "GET" && r.path === "/control/state").length;
    await page.goto("/live");
    const link = page.getByTestId("live-link");
    await expect(link).toContainText("Live updates on");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    // Exactly one refresh of the page is held and never answered; every other request is answered.
    let held = 0;
    let after = 0;
    await page.route("**/*", async (route) => {
      const h = route.request().headers();
      if (h["rsc"] === "1" && !h["next-router-prefetch"] && !h["next-router-segment-prefetch"]) {
        if (held === 0) {
          held += 1;
          return;
        }
        after += 1;
        // The first refresh after the held one is answered, three seconds late: long enough to read the header.
        if (after === 1) await new Promise((done) => setTimeout(done, 3000));
      }
      await route.fallback();
    });
    // An order event: on a page with live rows a snapshot event is a read of the engines, and draws the page only if that read shows a change.
    await emit("order");
    await expect.poll(() => held, { timeout: 15_000 }).toBe(1);
    await expect(link).toHaveAttribute("data-refreshing", "");
    // Past the limit the header stops saying the updates are on.
    await expect(link).toContainText("Updates stalled", { timeout: 30_000 });
    await expect(link).not.toContainText("Live updates on");
    await expect(link).toHaveAttribute("data-stalled", "");
    // Nothing was sent on top of the held refresh before the limit: one draw at a time still holds.
    expect(after).toBeLessThanOrEqual(1);
    // With no click, a new refresh is sent and lands, and the ones after it too.
    const before = await controlReads();
    await expect.poll(controlReads, { timeout: 30_000 }).toBeGreaterThan(before);
    expect(after).toBeGreaterThan(0);
    await expect(link).toContainText("Live updates on", { timeout: 30_000 });
    await expect(link).not.toHaveAttribute("data-stalled", "");
    await expect(link).not.toHaveAttribute("data-refreshing", "", { timeout: 15_000 });
    const later = await controlReads();
    await expect.poll(controlReads, { timeout: 20_000 }).toBeGreaterThan(later);
    await expect(page.getByTestId("not-current")).toHaveCount(0);
    expect(held).toBe(1);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});

test.describe("content security policy", () => {
  for (const path of ["/", "/today", "/options", "/live", "/trades", "/no-such-page"]) {
    test(`${path} runs under a nonce policy with nothing blocked`, async ({ page }) => {
      const blocked: string[] = [];
      page.on("console", (m) => {
        if (/content security policy/i.test(m.text())) blocked.push(m.text());
      });
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (e) => console.error(`content security policy: ${e.violatedDirective} ${e.blockedURI}`));
      });
      const res = await page.goto(path);
      const csp = (await res!.headersArray()).filter((h) => h.name.toLowerCase() === "content-security-policy").map((h) => h.value);
      expect(csp).toHaveLength(1);
      expect(csp[0]).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
      expect(csp[0]).not.toContain("unsafe-eval");
      expect(csp[0]).toContain("default-src 'self'");
      // The page's own scripts ran (the stream is open) and the browser refused nothing.
      await expect(page.getByTestId("live-link")).toContainText("Live updates on");
      expect(blocked).toEqual([]);
    });
  }
  test("an api route's answer may load and run nothing", async ({ request }) => {
    const res = await request.get("/api/livez");
    const csp = res.headersArray().filter((h) => h.name.toLowerCase() === "content-security-policy").map((h) => h.value);
    expect(csp).toEqual(["default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"]);
  });
});
