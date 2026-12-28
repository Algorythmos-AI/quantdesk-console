import { request as pwRequest, type Page } from "@playwright/test";
import radarSchema from "../../contracts/ingest_radar.schema.json" with { type: "json" };
import { nyDate, nyDayBefore, nyInstant, nyStamp } from "../../src/lib/ny";
import { radarStatus, type RadarRead } from "../../src/lib/radar";
import { usualTime } from "../fixtures/radar";
import type { RadarSetup } from "../mock-api/radar";
import { expect, mockLog, scan, seen, test } from "./fixtures";

// The radar page against the mock api. The run may start at any minute of any day, so what the page should say of
// today is worked out here for that minute; the rules themselves are held minute by minute in test/unit/radar.test.ts.
const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8100}`;
async function hold(s: RadarSetup): Promise<void> {
  const ctx = await pwRequest.newContext();
  await ctx.post(`${API}/__radar`, { data: { today: "open", ...s } });
  await ctx.dispose();
}
const today = () => nyDate(Date.now());
const wordOf = (read: RadarRead, session: "open" | "closed" = "open") => radarStatus({ day: today(), today: today(), nowMs: Date.now(), read, session });
const radarReads = async () => (await mockLog()).filter((r) => r.path.startsWith("/api/edition/") && r.path.includes("kind=radar"));
/** The last weekday before today: the mock calendar's last session day. */
const lastDay = () => [1, 2, 3].map((n) => nyDayBefore(Date.now(), n)).find((d) => ![0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()))!;
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

test("today's edition: its day, its time and every part of it", async ({ page }) => {
  const day = today();
  const asOf = Date.now() >= Date.parse(usualTime(day)) ? usualTime(day) : new Date(Date.now() - 60_000).toISOString();
  await hold({ as_of: asOf });
  await page.goto("/radar");
  const head = seen(page, "radar-head");
  const want = wordOf({ kind: "here", asOf });
  await expect(head).toHaveAttribute("data-state", want.state);
  await expect(head).toContainText(want.word);
  await expect(head.getByRole("heading", { name: `Today's radar for ${nyStamp(day)}` })).toBeVisible();
  await expect(head).not.toContainText("Older radar");
  await expect(seen(page, "radar-made")).toContainText("ago");
  await expect(seen(page, "radar-prices")).toContainText("“Close of the session before, invented”");
  await expect(page.getByText("it places no order and changes nothing")).toBeVisible();
  await expect(seen(page, "radar-body")).toContainText("This page does not check them");
  await expect(seen(page, "radar-summary")).toContainText("An invented summary of an invented morning.");
  await expect(seen(page, "radar-mood")).toContainText("Neutral");
  await expect(seen(page, "radar-names").getByRole("heading")).toHaveText("Names (5)");
  await expect(seen(page, "radar-name").first()).toContainText("102.50");
  await expect(seen(page, "radar-name").first()).toContainText("+1.24%");
  await expect(seen(page, "radar-lists")).toContainText("AAA, BBB, MMM");
  await expect(seen(page, "radar-avoid")).toContainText("This list blocks nothing on the desk");
  await expect(seen(page, "radar-calendar")).toContainText("Invented sentiment survey");
  await expect(seen(page, "radar-scorecard")).toContainText("These are not the desk's trades");
  // The broker's number of a list is no use to a reader and is never sent to the browser.
  expect(await page.content()).not.toContain("987654");
});

test("a name's other figures and notes open from the keyboard", async ({ page }) => {
  await page.goto("/radar");
  const first = seen(page, "radar-name").first();
  const more = first.locator("summary");
  await expect(first.getByText("Invented results beat an invented guess.")).toBeHidden();
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(first.getByText("Invented results beat an invented guess.")).toBeVisible();
  await expect(first).toContainText("Source: Invented wire");
});

test("no edition for today: says so by the hour, and never puts an older one in its place", async ({ page }) => {
  await hold({ mode: "none_today" });
  await page.goto("/radar");
  const want = wordOf({ kind: "none" });
  await expect(seen(page, "radar-head")).toHaveAttribute("data-state", want.state);
  await expect(seen(page, "radar-head")).toContainText(want.word);
  await expect(seen(page, "radar-body")).toHaveCount(0);
  await expect(page.getByText("The invented summary of")).toHaveCount(0);
  expect((await radarReads()).every((r) => r.path.includes(`/${today()}?`))).toBe(true);
  await seen(page, "radar-before").click();
  await expect(page).toHaveURL(`/radar?day=${lastDay()}`);
  await expect(seen(page, "radar-head")).toContainText("Older radar, not today's");
  await expect(seen(page, "radar-summary")).toContainText(`The invented summary of ${lastDay()}.`);
});

test("a day without a session: none is due, and the next one is named", async ({ page }) => {
  await hold({ mode: "none_today", today: "closed" });
  await page.goto("/radar");
  await expect(seen(page, "radar-head")).toHaveAttribute("data-state", "none_due");
  await expect(seen(page, "radar-next")).toContainText("Its radar is due by");
});

test("once today's session has closed the page says so and names the next one", async ({ page }) => {
  await hold({ today: "over" });
  await page.goto("/radar");
  await expect(seen(page, "radar-next")).toContainText("Today's session has closed. The next session is");
  await hold({ mode: "none_today", today: "closed" });
  await page.goto("/radar");
  await expect(seen(page, "radar-next")).not.toContainText("has closed");
});

for (const mode of ["bare_404", "fails", "wrong_date", "wrong_kind", "off_contract"] as const) {
  test(`an answer that cannot be trusted (${mode}) is not known, and nothing of it is drawn`, async ({ page }) => {
    await hold({ mode });
    await page.goto("/radar");
    await expect(seen(page, "radar-head")).toHaveAttribute("data-state", "not_known");
    await expect(seen(page, "radar-head")).toContainText("Not known");
    await expect(seen(page, "radar-body")).toHaveCount(0);
    await expect(page.getByText("An invented summary")).toHaveCount(0);
    await expect(seen(page, "radar-head")).not.toContainText("has nothing");
  });
}

test("an edition with no time, one still to come and one from the evening before are never called on time", async ({ page }) => {
  const evening = new Date(nyInstant(nyDayBefore(Date.now(), 1), 18, 0)).toISOString();
  for (const [asOf, state] of [[null, "time_unknown"], [new Date(Date.now() + 86_400_000).toISOString(), "time_unknown"], [evening, "too_early"]] as const) {
    await hold({ as_of: asOf });
    await page.goto("/radar");
    await expect(seen(page, "radar-head")).toHaveAttribute("data-state", state);
    await expect(seen(page, "radar-head")).not.toContainText("Made on time");
  }
});

test("a page left open without being drawn again stops saying on time", async ({ page }) => {
  await page.clock.install();
  await page.goto("/radar");
  await expect(seen(page, "radar-head")).toBeVisible();
  await page.route("**/radar*", (r) => r.abort());
  await page.clock.fastForward(180_000);
  await expect(seen(page, "radar-head").locator('[data-sourced="late"]')).toContainText("this may no longer hold");
  await expect(seen(page, "radar-sentence")).toContainText("Load it again");
});

test("an edition with only its date: every missing part is named", async ({ page }) => {
  await hold({ mode: "sparse" });
  await page.goto("/radar");
  const lacks = seen(page, "radar-lacks");
  await expect(lacks).toContainText("Not in this radar:");
  for (const part of ["summary", "names", "calendar", "scorecard"]) await expect(lacks).toContainText(part);
  await expect(seen(page, "radar-names")).toHaveCount(0);
  await expect(seen(page, "radar-prices")).toHaveText("It does not say when its prices are from.");
});

test("parts that are there and empty say so", async ({ page }) => {
  await hold({ mode: "empty" });
  await page.goto("/radar");
  await expect(seen(page, "radar-names")).toContainText("It lists no names.");
  await expect(seen(page, "radar-avoid")).toContainText("It names none.");
  await expect(seen(page, "radar-calendar")).toContainText("It lists no events.");
});

test("a hostile document is only words: no script, no link, no picture, no stretched page", async ({ page, isMobile }) => {
  const outside: string[] = [];
  page.on("request", (r) => { if (new URL(r.url()).hostname !== "127.0.0.1" && r.url().startsWith("http")) outside.push(r.url()); });
  await hold({ mode: "hostile" });
  await page.goto("/radar");
  const body = seen(page, "radar-body");
  await expect(body).toContainText("https://evil.example/login");
  for (const s of await body.locator("summary").all()) await s.click();
  await expect(body.locator('a:not([href^="/"]), img, script, iframe')).toHaveCount(0);
  await expect(page.locator('a[href*="evil"], a[href^="javascript"]')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __owned?: number }).__owned)).toBeUndefined();
  expect(await body.innerText()).not.toMatch(/[\u202A-\u202E\u200B]/);
  // Its own report address passes the contract, and still never reaches the browser.
  const html = await page.content();
  expect(html).not.toContain("report-7f3a");
  expect(html).not.toContain(radarSchema.properties.report_url.pattern.replace(/[\\^]/g, "").replace("https://", ""));
  await expect(seen(page, "radar-lacks")).toContainText("2 figures in it cannot be right");
  await noSideways(page);
  expect(outside).toEqual([]);
  if (isMobile) expect(await scan(page)).toEqual([]);
});

test("a long list of names stays inside the page", async ({ page }) => {
  await hold({ mode: "many" });
  await page.goto("/radar");
  await expect(seen(page, "radar-name")).toHaveCount(26);
  await noSideways(page);
});

test("on the narrowest phone the longest figures are never cut off: the names pan, and the keyboard reaches them", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await hold({ mode: "wide" });
  await page.goto("/radar");
  const box = page.getByRole("region", { name: "The radar's names" });
  await expect(box).toContainText("999999.99");
  await expect(box).toContainText(/9,?999\.99%/);
  await noSideways(page);
  // Every figure's own text lies inside the box's scrolled width, so it can be panned to.
  expect(await box.evaluate((b) => [...b.querySelectorAll("td")].every((c) => c.scrollWidth <= c.clientWidth + 1 && c.getBoundingClientRect().right <= b.getBoundingClientRect().left - b.scrollLeft + b.scrollWidth + 1))).toBe(true);
  await box.focus();
  await expect(box).toBeFocused();
  expect(await scan(page)).toEqual([]);
});

test("an older day is opened by its date, marked as older, and drawn from that day's edition alone", async ({ page }) => {
  await page.goto("/radar");
  const form = page.getByTestId("radar-days").locator("form");
  await form.getByLabel("Any day").fill(lastDay());
  await form.getByRole("button", { name: "Open" }).click();
  await expect(page).toHaveURL(`/radar?day=${lastDay()}`);
  const head = seen(page, "radar-head");
  await expect(head).toHaveAttribute("data-day", lastDay());
  await expect(head).toContainText("Older radar, not today's");
  await expect(head).not.toContainText("Today's radar for");
  await expect(seen(page, "radar-summary")).toContainText(`The invented summary of ${lastDay()}.`);
  await head.getByRole("link", { name: "Today's radar" }).click();
  await expect(head).toHaveAttribute("data-day", today());
});

test("a day that is not a date is never sent to the api", async ({ page }) => {
  for (const bad of ["2027-02-30", "today", "../../control/state", "2027-01-05&kind=options"]) {
    await page.goto(`/radar?day=${encodeURIComponent(bad)}`);
    await expect(page.getByTestId("radar-bad-day")).toContainText("nothing was read");
  }
  expect(await radarReads()).toEqual([]);
});

test("the page only reads: it has no control of its own and calls none", async ({ page }) => {
  await page.goto("/radar");
  await expect(seen(page, "radar-body")).toBeVisible();
  await expect(page.locator("main form")).toHaveCount(1);
  await expect(page.locator("main form")).toHaveAttribute("method", "get");
  expect((await mockLog()).filter((r) => r.method !== "GET")).toEqual([]);
});
