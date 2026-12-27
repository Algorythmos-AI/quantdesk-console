import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { autoAnswer } from "../mock-api/auto";
import { expect, mockLog, scan, seen, test } from "./fixtures";

const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8100}`;

// Home and Last night, drawn by the real console against the mock api. The mock desk lives on the real clock, so which
// night is reported changes with the hour and the day the tests run: what is asserted here holds at any hour. The
// rules themselves are pinned on invented nights in test/unit/morning.test.ts and test/unit/morning-input.test.ts.

const PHONE = { width: 390, height: 844 };
const ROWS = ["Bot ran start to finish", "Armed", "Trades", "Everything closed", "Books match the broker"];
/** Every verdict the page may give from the reads the api serves today: never "green" and never "amber". */
const FROM_TODAYS_READS = /^(red|not_known|closed|owner_off)$/;

const verdict = (page: Page) => page.getByTestId("morning-verdict");

test("on a 390 px phone: one heading, the night named, the verdict as an icon and a word, and nothing to scroll sideways", async ({ page }) => {
  await page.setViewportSize(PHONE);
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  await expect(page.locator("h1")).toHaveText("Home");
  await expect(page.getByTestId("morning-night")).toBeVisible();
  // The word and the icon together, never colour alone.
  await expect(page.getByTestId("verdict-word")).toHaveText(/^(Problem|Not known|Closed|Off by you)$/);
  await expect(verdict(page).locator("svg").first()).toBeVisible();
  await expect(page.getByTestId("morning-as-at")).toContainText(/As at \w{3}, \w{3} \d{1,2}, \d{2}:\d{2} New York/);
  // The reader's own clock is added in the browser, beside New York's.
  await expect(page.getByTestId("morning-as-at").getByTestId("local-time")).toContainText(/\d{2}:\d{2} your time/);
  await expect(page.locator("main h2")).toHaveCount(3);
  await expect(page.locator("main h2").nth(1)).toHaveText("Needs you");
  await expect(page.locator("main h2").nth(2)).toHaveText("Tonight");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("Last night on a 390 px phone: the same verdict, then what happened, then where the detail is", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/");
  const word = await page.getByTestId("verdict-word").innerText();
  await page.getByTestId("home-more").getByRole("link", { name: "What happened" }).click();
  await expect(page).toHaveURL(/\/last-night$/);
  await expect(page.locator("h1")).toHaveText("Last night");
  await expect(seen(page, "verdict-word")).toHaveText(word, { ignoreCase: true });
  await expect(page.locator("main h2")).toHaveCount(5);
  await expect(page.locator("main h2").nth(1)).toHaveText("Needs you");
  // On a closed day (a weekend, a holiday) the heading names the last session; when it does is pinned in the unit tests.
  await expect(page.locator("main h2").nth(2)).toHaveText(/^What it did, and why/);
  await expect(page.locator("main h2").nth(3)).toHaveText(/^What happened( on (Mon|Tue|Wed|Thu|Fri), [A-Z][a-z]{2} \d{1,2})?$/);
  await expect(page.locator("main h2").nth(4)).toHaveText("Look closer");
  await expect(page.locator("[data-testid^='morning-row-']").getByTestId("morning-label")).toHaveText(ROWS);
  await expect(page.getByTestId("morning-zones")).toContainText("New York");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const link of await page.getByTestId("morning-closer").getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });
    test(`Home passes the accessibility scan in ${scheme}, has no ISO time in its text and names each region once`, async ({ page }) => {
      await page.goto("/");
      await expect(verdict(page)).toBeVisible();
      expect(await scan(page)).toEqual([]);
      const text = await page.locator("body").innerText();
      expect(text.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/g) ?? []).toEqual([]);
      const r = await new AxeBuilder({ page }).withRules(["landmark-unique"]).analyze();
      expect(r.violations.map((v) => v.nodes.map((n) => n.target.join(" ")))).toEqual([]);
    });
    test(`Home and Last night pass the accessibility scan in ${scheme} with a problem, with nothing held and with the api down`, async ({ page, scenario }) => {
      for (const name of ["latched", "disarmed_held", "down"]) {
        await scenario(name);
        for (const path of ["/", "/last-night"]) {
          await page.goto(path);
          await expect(verdict(page), `${name} ${path}`).toBeVisible();
          expect(await scan(page), `${name} ${path}`).toEqual([]);
        }
      }
    });
  });
}

test("whatever the mock desk holds, the page never says the night worked: the night's own record is not served", async ({ page, scenario }) => {
  for (const name of ["default", "disarmed_held", "disarmed_holding", "delivered", "stale", "unprotected", "closed_today", "trades_unlisted", "control_old", "snapshots_down", "latched", "first_live", "down"]) {
    await scenario(name);
    await page.goto("/");
    await expect(verdict(page), name).toHaveAttribute("data-verdict", FROM_TODAYS_READS);
    await expect(page.getByTestId("verdict-word"), name).not.toHaveText(/Worked|Check/);
    await expect(page.locator("main"), name).not.toContainText("Worked as planned");
    await page.goto("/last-night");
    await expect(verdict(page), name).toHaveAttribute("data-verdict", FROM_TODAYS_READS);
    // The two rows the api cannot fill yet say so (or, on a day with no session, that there was none): never a yes.
    for (const row of ["bot", "books"]) await expect(page.getByTestId(`morning-row-${row}`), name).toContainText(/Not visible here|No session|Not known/);
    await expect(page.getByTestId(`morning-row-books`), name).not.toContainText("Yes");
  }
});

test("a desk that holds nothing is still not known on a session night: flat is said, the rest is not assumed", async ({ page, scenario }) => {
  await scenario("disarmed_held");
  await page.goto("/");
  await expect(verdict(page)).toHaveAttribute("data-verdict", /^(not_known|closed)$/);
  const kind = await verdict(page).getAttribute("data-verdict");
  if (kind === "not_known") {
    await expect(verdict(page)).toContainText("Do not assume it worked");
    // Never "nothing needs you" over a night that is not known: what cannot be seen, and where to look.
    await expect(page.getByTestId("morning-needs")).not.toContainText("Nothing seen here needs you.");
    await expect(page.getByTestId("morning-needs").locator("li").first()).toBeVisible();
  }
});

test("api down: every read that failed is said in its place, and the page still draws", async ({ page, scenario }) => {
  await scenario("down");
  await page.goto("/");
  await expect(verdict(page)).toHaveAttribute("data-verdict", "not_known");
  await expect(verdict(page)).toContainText("Do not assume it worked");
  await expect(page.getByTestId("morning-night")).toHaveText("Which night this is could not be read");
  const failed = page.getByTestId("read-failed");
  for (const what of ["Arming and kill switches", "Record of actions", "Trades", "Desk health", "Session calendar"]) await expect(failed.filter({ hasText: `${what}: unknown.` })).toHaveCount(1);
  await expect(page.getByTestId("morning-needs").locator("li").first()).toBeVisible();
  await expect(page.getByTestId("morning-next")).toContainText("Not known");
  await expect(page.getByTestId("home-money")).toContainText("Not known");
  await expect(page.getByTestId("home-money")).not.toContainText("US$");
  await page.goto("/last-night");
  await expect(page.getByTestId("morning-closer").getByRole("link")).toHaveCount(6);
});

test("no calendar: the night and tonight are not known, never a weekday guess", async ({ page, scenario }) => {
  await scenario("first_live");
  await page.goto("/");
  await expect(verdict(page)).toHaveAttribute("data-verdict", "not_known");
  await expect(page.getByTestId("morning-night")).toHaveText("Which night this is could not be read");
  await expect(page.getByTestId("morning-tonight").getByTestId("read-failed")).toContainText("Session calendar: unknown.");
  await expect(page.getByTestId("morning-next")).toContainText("Not known");
});

test("a latch on a snapshot row is a problem, said in plain words", async ({ page, scenario }) => {
  await scenario("latched");
  await page.goto("/");
  await expect(verdict(page)).toBeVisible();
  // While a session is open the night reported is the day before: the limit of today is told as now, and is asked for,
  // but it is no fault of that night. The seeded calendar opens every weekday, 09:30 to 16:00 New York.
  const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
  const minute = ny.getHours() * 60 + ny.getMinutes();
  const running = ny.getDay() % 6 !== 0 && minute >= 570 && minute < 960;
  await expect(page.getByTestId("morning-running")).toHaveCount(running ? 1 : 0);
  await expect(verdict(page)).toHaveAttribute("data-verdict", running ? "not_known" : "red");
  await expect(page.getByTestId("verdict-word")).toHaveText(running ? "Not known" : "Problem");
  await expect(verdict(page)).toContainText(/the loss limit for the day is on/i);
  if (running) await expect(verdict(page)).toContainText("Now, and no part of this night: a safety latch is on");
  await expect(page.getByTestId("morning-needs")).toContainText("Open Today to see the latch and what it holds off.");
});

test("the page only reads: no button, form or field of its own, and automatic arming is one read-only line", async ({ page }) => {
  await page.goto("/");
  await expect(verdict(page)).toBeVisible();
  await expect(page.locator("main").locator("button, form, input, select, textarea, [role='switch'], [role='checkbox']")).toHaveCount(0);
  await expect(page.getByTestId("morning-auto")).toHaveText(/Automatic arming:\s*Not known\s*Open Switch/);
  // The dollars are a word and a figure together, or not known: never a bare sign or a colour.
  await expect(page.getByTestId("home-money-figure")).toHaveText(/^(Not known|No trade closed|(Made|Lost|Flat) US\$[\d,]+\.\d{2})$/);
  await expect(page.getByTestId("home-money")).toContainText(/before fees|could not|cannot/);
});

test("the old Morning address leads to Home, and Today is still there under Controls", async ({ page }) => {
  await page.goto("/morning");
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.locator("h1")).toHaveText("Home");
  const nav = page.getByRole("navigation", { name: "Sections" });
  await expect(nav.getByTestId("nav-sections").getByRole("link", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
  await page.goto("/today");
  await expect(page.locator("h1")).toHaveText("Today");
  await expect(nav.getByTestId("nav-pages").getByRole("link", { name: "Today", exact: true })).toHaveAttribute("aria-current", "page");
});

test("every closed trade priced: the dollars are a word and a figure, for the session and for its week", async ({ page, scenario }) => {
  await scenario("trades_priced");
  await page.goto("/");
  const money = page.getByTestId("home-money");
  await expect(money).toContainText("Made or lost on closed trades");
  await expect(page.getByTestId("home-money-figure")).toHaveText(/^(No trade closed|(Made|Lost|Flat) US\$[\d,]+\.\d{2})$/);
  await expect(page.getByTestId("home-money-week")).toHaveText(/^That week so far: (No trade closed|(Made|Lost|Flat) US\$[\d,]+\.\d{2}, \d+ trades?|Not known\. This page does not read back to its first day)\.$/);
  await expect(money).toContainText("before fees");
  await expect(money).toContainText("not the figure the loss limits use");
  expect(await scan(page)).toEqual([]);
});

test("Last night carries what the verdict points to, and says itself that the calendar failed", async ({ page, scenario }) => {
  await page.goto("/");
  const needs = await page.getByTestId("morning-needs").innerText();
  await page.goto("/last-night");
  await expect(page.getByTestId("morning-needs")).toHaveText(needs.replace(/\s+/g, " ").trim(), { useInnerText: true });
  await scenario("down");
  await page.goto("/last-night");
  await expect(page.getByTestId("read-failed").filter({ hasText: "Session calendar: unknown." })).toHaveCount(1);
});

test("Home leads to the safety switches, and the Stop dialog names the place where Live is", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("home-more").getByRole("link", { name: "Disarm and safety switches" })).toHaveAttribute("href", "/today");
  await page.getByTestId("rail-stop").click();
  await expect(page.getByRole("dialog")).toContainText("on the Live page (Controls, Live)");
});

test("an unpriced trade: the dollars are not known, never a part of the sum", async ({ page, scenario }) => {
  await scenario("trades_unlisted");
  await page.goto("/");
  await expect(page.getByTestId("home-money-figure")).toHaveText("Not known");
});

test("each link under Look closer leads to its page", async ({ page }) => {
  for (const [name, path] of [["Today", "/today"], ["Options", "/options"], ["Trades", "/trades"], ["Readiness", "/readiness"], ["Live", "/live"], ["Calendar", "/calendar"]] as const) {
    await page.goto("/last-night");
    await page.getByTestId("morning-closer").getByRole("link", { name: new RegExp(`^${name}`) }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }
});

test("automatic arming is said in the Switch page's own word, and leads there", async ({ page, request }) => {
  const at = new Date(Date.now() - 60_000).toISOString();
  const given = { granted: true, granted_at: at, figures_match: true, figures_checked_at: new Date().toISOString() };
  for (const [auto, word] of [
    [autoAnswer(given, { state: "on", reported_at: new Date().toISOString() }), "On"],
    [autoAnswer({ ...given, figures_match: false }, { state: "on", reported_at: new Date().toISOString() }), "Limits differ"],
    [autoAnswer(given, { state: "on", reported_at: at }), "Yes in, not answered yet"],
    [autoAnswer(), "Off"],
    [autoAnswer(given, { state: "not_known" }), "Not known"],
  ] as const) {
    await request.post(`${API}/__auto`, { data: { auto } });
    await page.goto("/");
    await expect(page.getByTestId("morning-auto")).toHaveText(new RegExp(`Automatic arming:\\s*${word}\\s*Open Switch`));
    expect(await scan(page)).toEqual([]);
    await page.getByTestId("morning-auto").getByRole("link").click();
    await expect(page).toHaveURL(/\/switch$/);
    await expect(page.getByTestId("switch-state")).toContainText(word);
  }
});

test("at twice the text size on a 375 px phone, nothing of Morning or of Switch runs past the screen", async ({ page, request, scenario }) => {
  await scenario("trades_priced");
  await page.setViewportSize({ width: 375, height: 667 });
  const at = new Date(Date.now() - 60_000).toISOString();
  await request.post(`${API}/__auto`, { data: { auto: autoAnswer({ granted: true, granted_at: new Date(Date.now() - 600_000).toISOString(), figures_match: false, figures_checked_at: at }, { state: "suspended", reason_code: "AUTO_RESTART", since: at, reported_at: at }) } });
  for (const path of ["/", "/last-night", "/switch"]) {
    await page.goto(path);
    if (path !== "/last-night") await expect(page.locator("main")).toContainText("Automatic arming");
    if (path !== "/switch") await expect(page.getByTestId("local-time").first()).toBeVisible();
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const past = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      return [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > width + 1).map((e) => `${e.closest("[data-testid]")?.getAttribute("data-testid")}: ${(e.textContent ?? "").slice(0, 40)}`);
    });
    expect(past, path).toEqual([]);
  }
});

test("the night's story: what it bought and why, what bought nothing, what was refused, and that the rest is not visible", async ({ page, scenario }) => {
  await scenario("night_story");
  await page.setViewportSize(PHONE);
  await page.goto("/last-night");
  const clone = seen(page, "story-options_clone");
  await expect(clone.getByTestId("story-summary")).toHaveText("Bought twice. 1 buy order ended with nothing bought. 3 requests were refused.");
  const rows = clone.getByTestId("story-bought");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Made US$18.00");
  await expect(rows.nth(0)).toContainText("Invented");
  await expect(rows.nth(0)).toContainText("10:05 New York");
  await expect(page.getByTestId(/^story-(options_clone|gap_hunter)$/).first()).toHaveAttribute("data-testid", "story-options_clone");
  await expect(rows.nth(1)).toContainText("Lost US$20.00");
  await expect(rows.nth(1)).toContainText("The stop order sold it");
  await expect(clone.getByTestId("story-refused")).toHaveCount(2);
  await expect(seen(page, "story-gap_hunter")).toContainText("No order from this night is on file.");
  await expect(seen(page, "story-passed")).toContainText("Not visible here yet");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await scan(page)).toEqual([]);
});

test("only Last night asks for the orders of the night: Home's verdict does not wait for them", async ({ page, scenario }) => {
  await scenario("night_story");
  const orders = async () => (await mockLog()).filter((l) => l.method === "GET" && l.path.startsWith("/orders?")).length;
  const before = await orders();
  await page.goto("/");
  await expect(verdict(page)).toBeVisible();
  expect(await orders()).toBe(before);
  await page.goto("/last-night");
  await expect(seen(page, "night-story")).toBeVisible();
  expect(await orders()).toBe(before + 2);
});

test("with the api down the story says that the night is not known, never that nothing happened", async ({ page, scenario }) => {
  await scenario("down");
  await page.goto("/last-night");
  await expect(seen(page, "night-story")).toContainText("Which night this is could not be read");
  await expect(seen(page, "night-story")).not.toContainText("No order");
});
