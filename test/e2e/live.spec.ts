import type { Page } from "@playwright/test";
import { emit, emitOrders, expect, mockLog, streamQuiet, streamRewind, test } from "./fixtures";

// The live layer: an order event, a fill or a change of the positions is on screen within two seconds of reaching the
// console, in its place, without the page being drawn again. In most of these tests the page's own redraw requests are
// held (never answered) once the page is up, so only the live store can have put a change on screen.

/** An order event must be on screen this soon after the api's stream carries it. */
const ON_SCREEN_MS = 2000;

const rows = (page: Page) => page.getByTestId("today").getByTestId("timeline").locator("li");
const liveReads = async () => (await mockLog()).filter((l) => l.method === "GET" && l.path.startsWith("/orders?")).length;

/** Opens an engine's page, waits for the stream, and puts the first event through (it has nothing to follow on from, so it is read). */
async function open(page: Page, path = "/gap-hunter", engine = "gap_hunter"): Promise<number> {
  await page.goto(path);
  await expect(page.getByTestId("live-link")).toContainText("Live updates on");
  const before = await rows(page).count();
  await emitOrders({ engine });
  await expect(rows(page)).toHaveCount(before + 1);
  await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
  return before + 1;
}

/** From here on no redraw of the page is answered. */
const holdRedraws = (page: Page) => page.route(/_rsc=/, () => undefined);

/** The page's reads through `/api/live/...`: how many were asked for, and a wait until none has been under way for a moment. */
function watchReads(page: Page) {
  const asked: string[] = [];
  let open_ = 0;
  let quietSince = Date.now();
  const mine = (u: string) => new URL(u).pathname.startsWith("/api/live/");
  const done = (u: string) => {
    if (!mine(u)) return;
    open_ -= 1;
    quietSince = Date.now();
  };
  page.on("request", (r) => {
    if (!mine(r.url())) return;
    asked.push(new URL(r.url()).pathname + new URL(r.url()).search);
    open_ += 1;
  });
  page.on("requestfinished", (r) => done(r.url()));
  page.on("requestfailed", (r) => done(r.url()));
  return {
    asked,
    /** The reads the page makes when its stream comes up are over. */
    settled: async (atLeast = 1) => {
      await expect.poll(() => asked.length >= atLeast && open_ === 0 && Date.now() - quietSince > 700, { timeout: 15_000 }).toBe(true);
    },
  };
}

// What one draw of each page asks of the api. A change here is a change of what a page reads: make it on purpose.
// Every page reads the calendar once, today and the next ten days, for the market phase in the strip; the pages that
// read the desk use that same read for whether the market is open, which sets the tone of a hold. The calendar page
// reads its own range on top.
const PINNED_READS: Record<string, Record<string, number>> = {
  "/today": { "/calendar?from=…&to=…": 1, "/control/state": 1, "/deliveries": 1, "/health": 1, "/readiness": 1, "/snapshot/gap_hunter": 1, "/snapshot/options_clone": 1 },
  "/live": { "/calendar?from=…&to=…": 1, "/control/state": 1, "/deliveries": 1, "/health": 1, "/snapshot/gap_hunter": 1, "/snapshot/options_clone": 1 },
  "/options": {
    "/api/edition/…?kind=options": 1,
    "/api/focus": 1,
    "/calendar?from=…&to=…": 1,
    "/control/state": 1,
    "/decisions?day=…&engine=options_clone": 1,
    "/health": 1,
    "/orders?engine=options_clone&limit=500": 1,
    "/snapshot/gap_hunter": 1,
    "/snapshot/options_clone": 1,
    "/tca?engine=options_clone&limit=30": 1,
  },
  "/gap-hunter": { "/calendar?from=…&to=…": 1, "/control/state": 1, "/health": 1, "/orders?engine=gap_hunter&limit=500": 1, "/snapshot/gap_hunter": 1, "/snapshot/options_clone": 1 },
  "/calendar": { "/calendar?from=…&to=…": 2, "/control/state": 1, "/health": 1, "/snapshot/gap_hunter": 1, "/snapshot/options_clone": 1 },
  // Pages with no switch of their own: the control state, the calendar and the engines' snapshots (the environment,
  // D-032) are read for the strip at the top of the frame.
  "/trades": { "/calendar?from=…&to=…": 1, "/control/state": 1, "/snapshot/gap_hunter": 1, "/snapshot/options_clone": 1, "/trades?limit=500&since=…": 1 },
  "/engineering": { "/calendar?from=…&to=…": 1, "/control/state": 1, "/snapshot/gap_hunter": 1, "/snapshot/options_clone": 1 },
};

test.describe("the live layer", () => {
  test("an order event is on screen within two seconds, put in its place: no redraw, no read, and the rows that were there are not drawn again", async ({ page }, info) => {
    const n = await open(page);
    await holdRedraws(page);
    await rows(page).first().evaluate((el) => ((el as unknown as { kept: boolean }).kept = true));
    const reads = await liveReads();
    const asked: string[] = [];
    page.on("request", (r) => void (new URL(r.url()).pathname.startsWith("/api/live/") ? asked.push(r.url()) : null));

    const t0 = Date.now();
    await emitOrders({ engine: "gap_hunter" });
    await expect(rows(page)).toHaveCount(n + 1, { timeout: ON_SCREEN_MS });
    const ms = Date.now() - t0;
    info.annotations.push({ type: "event-to-screen-ms", description: String(ms) });
    console.log(`event-to-screen-ms ${info.project.name} ${ms}`);
    expect(ms).toBeLessThan(ON_SCREEN_MS);

    expect(await rows(page).first().evaluate((el) => (el as unknown as { kept?: boolean }).kept === true), "the row that was there is the same node").toBe(true);
    expect(asked, "it was put in place from the event itself").toEqual([]);
    expect(await liveReads()).toBe(reads);
  });

  test("a burst of fifty events is a bounded number of updates, and the last one is on screen", async ({ page }) => {
    const n = await open(page);
    await holdRedraws(page);
    await page.evaluate(() => {
      const w = window as unknown as { updates: number };
      w.updates = 0;
      new MutationObserver(() => (w.updates += 1)).observe(document.querySelector('[data-testid="today"]')!, { childList: true, subtree: true });
    });
    const asked: string[] = [];
    page.on("request", (r) => void (new URL(r.url()).pathname.startsWith("/api/live/") ? asked.push(r.url()) : null));
    const t0 = Date.now();
    await emitOrders({ engine: "gap_hunter", n: 50 });
    await expect(rows(page)).toHaveCount(n + 50, { timeout: ON_SCREEN_MS });
    expect(Date.now() - t0).toBeLessThan(ON_SCREEN_MS);
    const updates = await page.evaluate(() => (window as unknown as { updates: number }).updates);
    expect(updates).toBeGreaterThan(0);
    expect(updates, "fifty events, a handful of updates").toBeLessThanOrEqual(10);
    expect(asked.length, "and no read for each").toBeLessThanOrEqual(1);
  });

  test("an event sent twice is one row, and one that arrives late is not put in out of order", async ({ page }) => {
    const n = await open(page);
    await holdRedraws(page);
    await emitOrders({ engine: "gap_hunter", n: 2 });
    await expect(rows(page)).toHaveCount(n + 2);
    await emitOrders({ replay: 1 }); // the last one again
    await emitOrders({ replay: 2 }); // and the one before it, after it
    await emitOrders({ engine: "gap_hunter" });
    await expect(rows(page)).toHaveCount(n + 3);
    await page.waitForTimeout(400);
    await expect(rows(page)).toHaveCount(n + 3);
    const times = await rows(page).locator("time").allTextContents();
    expect([...times].sort()).toEqual(times);
  });

  test("a gap in the stream is read, never guessed: the missed event is on screen too", async ({ page }) => {
    const n = await open(page);
    await holdRedraws(page);
    const asked: string[] = [];
    page.on("request", (r) => void (new URL(r.url()).pathname.startsWith("/api/live/") ? asked.push(new URL(r.url()).pathname) : null));
    await emitOrders({ engine: "gap_hunter", unsent: true }); // the api holds it; the stream never carried it
    await page.waitForTimeout(300);
    await expect(rows(page)).toHaveCount(n);
    await emitOrders({ engine: "gap_hunter" });
    await expect(rows(page)).toHaveCount(n + 2, { timeout: ON_SCREEN_MS });
    expect(asked).toEqual(["/api/live/gap_hunter"]);
  });

  test("a fill is in the Options Clone's fills and counts within two seconds, with no redraw", async ({ page }) => {
    await page.goto("/options");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await emitOrders({ engine: "options_clone" });
    await expect(page.getByTestId("decisions").getByText(/Every order event today \(\d+\)/)).toBeVisible();
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    const fills = await page.getByTestId("fill-row").count();
    await emitOrders({ engine: "options_clone", event: "fill" });
    await expect(page.getByTestId("fill-row")).toHaveCount(fills + 1, { timeout: ON_SCREEN_MS });
    await expect(page.getByTestId("fills").getByTestId("live-note")).toContainText("Fills read");
  });

  test("a change of the positions is read through the console and drawn in place", async ({ page, scenario }) => {
    const first = watchReads(page);
    await page.goto("/options");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await expect(page.getByTestId("positions")).toContainText("Flat: no open contract.");
    // The read the page makes when its stream comes up is over before the change this test is about: an engine is read
    // at most once every 1.5 s (live-store.tsx), so a change right after that read waits its turn.
    await first.settled();
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    await scenario("options_trade");
    await emit("snapshot");
    await expect(page.getByTestId("option-position-row")).toHaveCount(1, { timeout: ON_SCREEN_MS });
    await expect(page.getByTestId("option-position-row")).toContainText("Protected · 1 stop");
  });

  test("on Live, a new position is drawn in place while the owner is in a kill dialog: what was typed stays, the rows that were there stay", async ({ page, scenario }) => {
    const first = watchReads(page);
    await page.goto("/live");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    // The reads the page makes when its stream comes up are over before the change this test is about.
    await first.settled(2);
    const held = page.getByTestId("engine-gap_hunter").getByTestId("position-row");
    await expect(held).toHaveCount(1);
    await expect(page.getByTestId("engine-options_clone").getByTestId("position-row")).toHaveCount(0);
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    const typed = page.getByRole("dialog").locator("input:not([type=hidden])").first();
    await typed.fill("OWNER_CHECK");
    await held.evaluate((el) => ((el as unknown as { kept: boolean }).kept = true));
    const asked: string[] = [];
    page.on("request", (r) => void (new URL(r.url()).pathname.startsWith("/api/live/") ? asked.push(new URL(r.url()).pathname + new URL(r.url()).search) : null));
    await scenario("options_trade");
    const t0 = Date.now();
    await emit("snapshot");
    await expect(page.getByTestId("engine-options_clone").getByTestId("position-row")).toHaveCount(1, { timeout: ON_SCREEN_MS });
    expect(Date.now() - t0).toBeLessThan(ON_SCREEN_MS);
    expect(await held.evaluate((el) => (el as unknown as { kept?: boolean }).kept === true), "the row that was there is the same node").toBe(true);
    await expect(typed).toHaveValue("OWNER_CHECK");
    await expect(page.getByRole("dialog")).toBeVisible();
    // Live shows positions only, so the order events are not read for it.
    await expect.poll(() => [...asked].sort()).toEqual(["/api/live/gap_hunter?part=snapshot", "/api/live/options_clone?part=snapshot"]);
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
  });

  test("reads never overlap: events during a slow read are answered by one more read after it", async ({ page, scenario }) => {
    await open(page);
    await holdRedraws(page);
    let open_ = 0;
    let most = 0;
    let total = 0;
    const mine = (u: string) => new URL(u).pathname.startsWith("/api/live/");
    page.on("request", (r) => {
      if (!mine(r.url())) return;
      open_ += 1;
      total += 1;
      most = Math.max(most, open_);
    });
    page.on("requestfinished", (r) => void (mine(r.url()) ? (open_ -= 1) : null));
    page.on("requestfailed", (r) => void (mine(r.url()) ? (open_ -= 1) : null));
    await scenario("slow");
    await emit("snapshot");
    await expect.poll(() => total).toBe(1);
    // Five more while that read is on its way (the api takes over a second to answer in this scenario).
    for (let i = 0; i < 5; i++) await emit("snapshot");
    await expect.poll(() => total, { timeout: 8000 }).toBe(2);
    await page.waitForTimeout(3000);
    expect(most).toBe(1);
    expect(total, "six events: one read, and one more after it").toBe(2);
  });

  test("while the api hangs during an event, the kill controls stay on the page, enabled, and a kill goes through", async ({ page, scenario }) => {
    await page.goto("/live");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await expect(page.getByTestId("position-row")).toHaveCount(1);
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    // The page's own redraws are held, so what is asserted below is the store's read alone.
    await holdRedraws(page);
    let asked = 0;
    page.on("request", (r) => void (new URL(r.url()).pathname.startsWith("/api/live/") ? (asked += 1) : null));
    await scenario("hang");
    await emit("snapshot"); // a read is now needed, and the api will not answer it
    await expect.poll(() => asked).toBe(1);
    const kill = page.getByRole("button", { name: /^Kill 1/ });
    await expect(kill).toBeVisible();
    await expect(kill).toBeEnabled();
    const t0 = Date.now();
    await kill.click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
    expect(Date.now() - t0).toBeLessThan(3000);
    // The rows that were there are still there: a read that got no answer takes nothing off the page, and says so.
    await expect(page.getByTestId("position-row")).toHaveCount(1);
    await expect(page.getByTestId("engine-gap_hunter").getByTestId("live-note")).toHaveAttribute("data-late", "", { timeout: 12_000 });
  });

  test("a stream that goes silent is said on the badge, the rows turn late with their age counting, and it heals by itself", async ({ page }) => {
    await page.clock.install();
    await open(page);
    await streamQuiet(true);
    await page.clock.runFor(50_000);
    await expect(page.getByTestId("live-link")).toContainText("Updates silent, retrying");
    const note = page.getByTestId("today").getByTestId("live-note");
    await expect(note).toHaveAttribute("data-quiet", "");
    await expect(note).toHaveAttribute("data-late", "");
    await expect(note).toContainText("Live updates are not arriving");
    await expect(page.getByTestId("today").locator("[data-live-rows]")).toHaveAttribute("data-live-rows", "late");
    // With the page's own redraws gone too, the rows' age keeps counting on the page's clock.
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    await page.clock.runFor(15_000);
    await expect(note).toContainText(/read (1[2-9]|2\d) s ago/);
    await streamQuiet(false);
    await page.unroute(/_rsc=/);
    await expect(async () => {
      await page.clock.runFor(5000);
      await expect(page.getByTestId("live-link")).toContainText("Live updates on", { timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await expect(async () => {
      await page.clock.runFor(5000);
      await expect(note).not.toHaveAttribute("data-late", "", { timeout: 1000 });
    }).toPass({ timeout: 20_000 });
  });

  test("a read that failed is tried again by itself, with no new event and no redraw", async ({ page, scenario }) => {
    const reads = watchReads(page);
    await page.goto("/live");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await reads.settled();
    await expect(page.getByTestId("engine-options_clone").getByTestId("position-row")).toHaveCount(0);
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    await scenario("down");
    await emit("snapshot");
    await expect(page.getByTestId("engine-gap_hunter").getByTestId("live-note")).toHaveAttribute("data-late", "");
    // The api answers again, with a new position. Nothing tells the page: its own next try finds it.
    const before = reads.asked.length;
    await scenario("options_trade");
    await expect(page.getByTestId("engine-options_clone").getByTestId("position-row")).toHaveCount(1, { timeout: 6000 });
    await expect(page.getByTestId("engine-gap_hunter").getByTestId("live-note")).not.toHaveAttribute("data-late", "", { timeout: 6000 });
    expect(reads.asked.length).toBeGreaterThan(before);
  });

  test("a failed read is tried again three times, each after a longer wait, and then left to the page's next draw", async ({ page, scenario }) => {
    const reads = watchReads(page);
    await page.goto("/live");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await reads.settled();
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    await scenario("down");
    const before = reads.asked.length;
    await emit("snapshot");
    // Two engines: the read of each fails, and each is tried again after 1 s, 2 s and 4 s. Then no more.
    await expect.poll(() => reads.asked.length - before, { timeout: 15_000 }).toBe(8);
    await page.waitForTimeout(6000);
    expect(reads.asked.length - before).toBe(8);
  });

  test("a change made before the stream had said its first word is read when it does", async ({ page, scenario }) => {
    // The stream is held back: the page is drawn and on screen well before the stream is up.
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/api/stream", async (r) => {
      await held;
      await r.continue();
    });
    const reads = watchReads(page);
    await page.goto("/options");
    await expect(page.getByTestId("positions")).toContainText("Flat: no open contract.");
    await holdRedraws(page);
    // The desk changes now: after the draw, and before the stream could tell the page of anything.
    await scenario("options_trade");
    expect(reads.asked).toEqual([]);
    release();
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await expect(page.getByTestId("option-position-row")).toHaveCount(1, { timeout: ON_SCREEN_MS });
  });

  test("a stream whose numbering went back is not taken as old news for ever: the page reads again and follows it", async ({ page }) => {
    const n = await open(page);
    await holdRedraws(page);
    // The api's journal was put back from a copy: the event this page opened with is gone from it, and its next
    // events are numbered below what the page has seen.
    await streamRewind(5500);
    for (let i = 0; i < 4; i += 1) await emitOrders({ engine: "gap_hunter" });
    await expect(rows(page)).toHaveCount(n - 1 + 4, { timeout: 5000 });
    // And the ones after follow on, in place.
    await emitOrders({ engine: "gap_hunter" });
    await expect(rows(page)).toHaveCount(n - 1 + 5, { timeout: ON_SCREEN_MS });
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
  });

  test("twenty snapshot events cost a bounded number of reads and no redraw of the page", async ({ page }) => {
    const reads = watchReads(page);
    let redraws = 0;
    // A redraw of this page: not the router looking again at the pages its links lead to.
    page.on("request", (r) => void (/_rsc=/.test(r.url()) && r.headers()["next-router-prefetch"] === undefined ? (redraws += 1) : null));
    await page.goto("/live");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await reads.settled();
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    const [reads0, redraws0, gets0] = [reads.asked.length, redraws, (await mockLog()).filter((l) => l.method === "GET").length];
    const t0 = Date.now();
    for (let i = 0; i < 20; i += 1) {
      await emit("snapshot");
      await page.waitForTimeout(250);
    }
    await reads.settled(reads0 + 1);
    const s = (Date.now() - t0) / 1000;
    const cost = { reads: reads.asked.length - reads0, redraws: redraws - redraws0, gets: (await mockLog()).filter((l) => l.method === "GET").length - gets0 };
    console.log(`snapshot-burst-cost live ${JSON.stringify(cost)} in ${s.toFixed(1)} s`);
    // Two engines, each read at most once per interval of 1.5 s (and once at the end); the page's own timer may draw once.
    expect(cost.reads).toBeLessThanOrEqual(2 * (Math.ceil(s / 1.5) + 1));
    expect(cost.redraws).toBeLessThanOrEqual(1);
  });

  test("on a page with no live rows a snapshot event still redraws the page", async ({ page, scenario }) => {
    const reads = watchReads(page);
    await page.goto("/today");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await scenario("latched");
    await emit("snapshot");
    await expect(page.getByTestId("safety-panel")).not.toHaveAttribute("data-overall", "clear", { timeout: 5000 });
    expect(reads.asked).toEqual([]);
  });

  test("on a page with live rows a snapshot event that changes more than the positions still redraws the page, within seconds", async ({ page, scenario }) => {
    let redraws = 0;
    page.on("request", (r) => void (/_rsc=/.test(r.url()) && r.headers()["next-router-prefetch"] === undefined ? (redraws += 1) : null));
    await page.goto("/live");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    // The page's timed draw has just run: the next one is ten seconds away.
    await expect.poll(() => redraws, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await scenario("latched");
    await emit("snapshot");
    await expect(page.getByTestId("safety-panel")).not.toHaveAttribute("data-overall", "clear", { timeout: 4000 });
  });

  test("a position entered on an earlier day is drawn the same by the page's draw and by a read between draws", async ({ page, scenario }) => {
    await scenario("overnight");
    const reads = watchReads(page);
    await page.goto("/options");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    const row = page.getByTestId("option-position-row");
    await expect(row).toHaveCount(1);
    await reads.settled();
    await expect(row).not.toContainText("entry fill not found");
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    const before = reads.asked.length;
    await emit("snapshot");
    await reads.settled(before + 1);
    await expect(row).not.toContainText("entry fill not found");
    await expect(row).toContainText(/\d+ (h|d)/);
  });

  test("the api reads behind one draw of each page are these, and this many", async ({ page }) => {
    // One draw and nothing else: the document alone, with no script run, no stream and no read from the browser.
    const draw = async (path: string) => {
      const before = (await mockLog()).length;
      const r = await page.request.get(path);
      expect(r.status()).toBe(200);
      const paths = (await mockLog()).slice(before).filter((l) => l.method === "GET").map((l) => l.path.replace(/(since|date|day|session)=[^&]*/g, "$1=…").replace(/\d{4}-\d{2}-\d{2}/g, "…"));
      const counts: Record<string, number> = {};
      for (const p of paths) counts[p] = (counts[p] ?? 0) + 1;
      return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));
    };
    const got: Record<string, Record<string, number>> = {};
    for (const path of ["/today", "/live", "/options", "/gap-hunter", "/calendar", "/trades", "/engineering"]) got[path] = await draw(path);
    expect(got).toEqual(PINNED_READS);
  });

  test("what the browser is handed for the live layer holds no broker id, no account label and no raw text; and only the console's own pages may ask", async ({ page, scenario }) => {
    await scenario("options_trade");
    // The mock api marks the broker's order id of every emitted event.
    await emitOrders({ engine: "options_clone", event: "fill" });
    await emitOrders({ engine: "gap_hunter" });
    const kept = ["e2e-stream-mark-7c1e", "b-ostop", "b-stop-1", "broker_order_id", "stop_order_ids", "broker_status", "account_ref", "live-main"];
    const handed: Record<string, string> = {};
    for (const path of ["/api/live/options_clone", "/api/live/gap_hunter", "/api/live/gap_hunter?part=snapshot"]) {
      const r = await page.request.get(path, { headers: { "sec-fetch-site": "same-origin" } });
      expect(r.status()).toBe(200);
      expect(r.headers()["cache-control"]).toBe("no-store");
      handed[path] = await r.text();
    }
    // The answers are real ones: rows and positions are in them.
    expect(JSON.parse(handed["/api/live/options_clone"]!).snapshot.view.positions).toHaveLength(1);
    expect(JSON.parse(handed["/api/live/gap_hunter"]!).orders.rows.length).toBeGreaterThan(0);
    expect(JSON.parse(handed["/api/live/gap_hunter?part=snapshot"]!).orders).toBeNull();
    // The pages' own payload carries the same seed to the panels.
    for (const path of ["/options", "/gap-hunter", "/live"]) {
      await page.goto(path);
      await expect(page.getByTestId("live-link")).toContainText("Live updates on");
      handed[path] = await page.content();
    }
    // The owner controls name the account by its label on every page, so a page is not searched for that.
    const onPage = (word: string) => word !== "live-main" && word !== "account_ref";
    for (const [path, text] of Object.entries(handed)) for (const word of kept) if (path.startsWith("/api/") || onPage(word)) expect(text.includes(word), `${path} holds ${word}`).toBe(false);

    const cross = await page.request.get("/api/live/gap_hunter", { headers: { "sec-fetch-site": "cross-site" } });
    expect(cross.status()).toBe(403);
    expect(await cross.json()).toMatchObject({ error: "CROSS_SITE" });
    const own = new URL(page.url()).origin;
    const refused: Record<string, Record<string, string>> = {
      "a sister site": { "sec-fetch-site": "same-site" },
      "typed into the address bar": { "sec-fetch-site": "none" },
      "no word from the browser and another origin": { origin: "https://evil.example" },
      "no word from the browser and a page elsewhere": { referer: "https://evil.example/x" },
      "the browser's word wins over the origin": { "sec-fetch-site": "cross-site", origin: own },
      "nothing at all": {},
    };
    // The page is left, and what it had under way is over: from here only this test asks anything of the console.
    await page.goto("about:blank");
    let logged = -1;
    await expect.poll(async () => { const was = logged; logged = (await mockLog()).length; return logged === was; }, { intervals: [700] }).toBe(true);
    for (const [name, headers] of Object.entries(refused)) expect((await page.request.get("/api/live/gap_hunter", { headers })).status(), name).toBe(403);
    expect((await mockLog()).length, "nothing is asked of the api for a request that is refused").toBe(logged);
    const let_in: Record<string, Record<string, string>> = {
      "the console's own page": { "sec-fetch-site": "same-origin" },
      "no word from the browser, the console's own origin": { origin: own },
      "no word from the browser, a page of the console": { referer: `${own}/live` },
    };
    for (const [name, headers] of Object.entries(let_in)) expect((await page.request.get("/api/live/gap_hunter", { headers })).status(), name).toBe(200);
    const before = (await mockLog()).length;
    for (const name of ["Gap_Hunter", "g", "gap-hunter", "gap_hunter%2F..%2Fx", "a".repeat(40)]) expect((await page.request.get(`/api/live/${name}`, { headers: { "sec-fetch-site": "same-origin" } })).status(), name).toBe(404);
    // A name that is not an engine's is refused before anything is asked of the api.
    expect((await mockLog()).filter((l) => l.path.includes("Gap_Hunter") || l.path.includes("gap-hunter")).length).toBe(0);
    expect(before).toBeGreaterThan(0);
  });

  test("more order events than one page are read page by page up to a cap, and the page says older ones are not shown", async ({ page, scenario }) => {
    await scenario("many_orders");
    await page.goto("/gap-hunter");
    await expect(page.getByTestId("progress-strip").getByTestId("older-not-shown")).toContainText("1,500");
    const pages = (await mockLog()).filter((l) => l.method === "GET" && l.path.startsWith("/orders?") && l.path.includes("engine=gap_hunter")).map((l) => new URL(l.path, "http://x").searchParams.get("before_id"));
    const first = pages.slice(0, 3);
    expect(first[0]).toBeNull();
    expect(Number(first[1])).toBeGreaterThan(Number(first[2]));
    // The day's own list is whole: the cap was reached in earlier days.
    await expect(page.getByTestId("today").getByTestId("older-not-shown")).toHaveCount(0);
  });
});
