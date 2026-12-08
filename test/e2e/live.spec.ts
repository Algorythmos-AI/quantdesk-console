import type { Page } from "@playwright/test";
import { emit, emitOrders, expect, mockLog, streamQuiet, test } from "./fixtures";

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
    await page.goto("/options");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await expect(page.getByTestId("positions")).toContainText("Flat: no open contract.");
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    await scenario("options_trade");
    await emit("snapshot");
    await expect(page.getByTestId("option-position-row")).toHaveCount(1, { timeout: ON_SCREEN_MS });
    await expect(page.getByTestId("option-position-row")).toContainText("Protected · 1 stop");
  });

  test("on Live, a new position is drawn in place while the owner is in a kill dialog: what was typed stays, the rows that were there stay", async ({ page, scenario }) => {
    await page.goto("/live");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    const held = page.getByTestId("engine-gap_hunter").getByTestId("position-row");
    await expect(held).toHaveCount(1);
    await expect(page.getByTestId("engine-options_clone").getByTestId("position-row")).toHaveCount(0);
    await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    await holdRedraws(page);
    await page.getByRole("button", { name: /Kill 1/ }).click();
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
    expect([...asked].sort()).toEqual(["/api/live/gap_hunter?part=snapshot", "/api/live/options_clone?part=snapshot"]);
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
    const kill = page.getByRole("button", { name: /Kill 1/ });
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

  test("what the browser is handed for the live layer holds no broker id, no account label and no raw text; and only the console's own pages may ask", async ({ page, scenario }) => {
    await scenario("options_trade");
    // The mock api marks the broker's order id of every emitted event.
    await emitOrders({ engine: "options_clone", event: "fill" });
    await emitOrders({ engine: "gap_hunter" });
    const kept = ["e2e-stream-mark-7c1e", "b-ostop", "b-stop-1", "broker_order_id", "stop_order_ids", "broker_status", "account_ref", "live-main"];
    const handed: Record<string, string> = {};
    for (const path of ["/api/live/options_clone", "/api/live/gap_hunter", "/api/live/gap_hunter?part=snapshot"]) {
      const r = await page.request.get(path);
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
    expect((await page.request.get("/api/live/gap_hunter", { headers: { "sec-fetch-site": "same-site" } })).status()).toBe(403);
    const before = (await mockLog()).length;
    for (const name of ["Gap_Hunter", "g", "gap-hunter", "gap_hunter%2F..%2Fx", "a".repeat(40)]) expect((await page.request.get(`/api/live/${name}`)).status(), name).toBe(404);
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
