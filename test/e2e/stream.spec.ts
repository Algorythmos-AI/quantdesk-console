import type { Page } from "@playwright/test";
import { emit, expect, streamClients, test } from "./fixtures";

// What the browser gets of the api's event stream. The mock api frames its events as the real api does, and marks
// everything it writes that the console must keep to itself with a text no real document holds.
const MARK = "e2e-stream-mark-7c1e";

/** Reads `/api/stream` in the page, as the browser gets it, into `window.__stream`. */
const listen = (page: Page) =>
  page.evaluate(async () => {
    const w = window as unknown as { __stream: string };
    w.__stream = "";
    const res = await fetch("/api/stream");
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        w.__stream += dec.decode(value, { stream: true });
      }
    })();
  });
const heard = (page: Page) => page.evaluate(() => (window as unknown as { __stream: string }).__stream);

test.describe("the relayed event stream", () => {
  test("is given only to the console's own pages", async ({ page, baseURL }) => {
    const ask = async (headers: Record<string, string>) => {
      const ctl = new AbortController();
      const res = await fetch(`${baseURL}/api/stream`, { headers: { "cf-access-jwt-assertion": "e2e.access.token", ...headers }, signal: ctl.signal });
      const out = { status: res.status, type: res.headers.get("content-type") ?? "" };
      ctl.abort();
      return out;
    };
    const own = new URL(baseURL!).origin;
    for (const [name, headers] of Object.entries({
      "another site, by the browser's word": { "sec-fetch-site": "cross-site" },
      "a sister site": { "sec-fetch-site": "same-site" },
      "typed into the address bar": { "sec-fetch-site": "none" },
      "no word from the browser and another origin": { origin: "https://evil.example" },
      "no word from the browser and a page elsewhere": { referer: "https://evil.example/x" },
      "the browser's word wins over the origin": { "sec-fetch-site": "cross-site", origin: own },
      "nothing at all": {},
    } as Record<string, Record<string, string>>)) {
      const r = await ask(headers);
      expect(r.status, name).toBe(403);
      expect(r.type, name).toContain("application/json");
    }
    for (const [name, headers] of Object.entries({
      "the console's own page": { "sec-fetch-site": "same-origin" },
      "no word from the browser, the console's own origin": { origin: own },
      "no word from the browser, a page of the console": { referer: `${own}/live` },
    } as Record<string, Record<string, string>>)) {
      const r = await ask(headers);
      expect(r.status, name).toBe(200);
      expect(r.type, name).toContain("text/event-stream");
    }
    // In a page, as the header's live link asks for it.
    await page.goto("/engineering");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
  });

  test("an order event reaches the browser as its type, its cursor and the fields the page draws from: no broker id, no account label", async ({ page }) => {
    await page.goto("/engineering");
    await listen(page);
    await emit("order");
    await expect.poll(() => heard(page)).toMatch(/event: order\n/);
    const text = await heard(page);
    const frame = /id: o\d+;s\d+\nevent: order\ndata: (\{[^\n]*\})\n\n/.exec(text);
    expect(frame, text).not.toBeNull();
    const data = JSON.parse(frame![1]!) as Record<string, unknown>;
    expect(Object.keys(data)).toEqual(["at", "engine", "seen", "order"]);
    expect(Object.keys(data.order as object)).toEqual(["event", "seq", "intent_id", "engine", "client_order_id", "qty_filled", "avg_price", "reason_code", "ts"]);
    expect(Date.parse(String(data.at))).toBeGreaterThan(Date.now() - 60_000);
    // The mock api puts the mark in the broker's order id and in its first line: neither is sent on.
    expect(text).not.toContain(MARK);
    expect(text).not.toMatch(/live-main|account_ref|broker|raw|quantdesk-api/);
  });

  test("an event with a denied field, a bad account label, an unknown type or no JSON never reaches the browser, and the next good one does", async ({ page }) => {
    await page.goto("/engineering");
    await listen(page);
    for (const kind of ["denied", "denied_raw", "bad_ref", "unknown_type", "not_json"]) await emit(kind);
    await emit("snapshot");
    await expect.poll(() => heard(page)).toMatch(/event: snapshot\n/);
    const text = await heard(page);
    expect(text).not.toContain(MARK);
    expect(text).not.toMatch(/headlines|subject|98765/);
    // Every line is one this console writes: its beat, a cursor, a known type, or the time and this console's clock alone.
    for (const line of text.split("\n")) expect(line).toMatch(/^(|id: o\d+;s\d+|event: (snapshot|beat|gap)|data: \{"seen":\d+\}|data: \{"at":"[0-9T:.Z-]+","seen":\d+\})$/);
    expect(text.match(/event: snapshot/g)).toHaveLength(1);
    expect(text).not.toMatch(/event: order/);
    // The page is told that something was not sent on, with where the stream had got to, and the header says so.
    expect(text).toMatch(/id: o\d+;s\d+\nevent: gap\n/);
    await expect(page.getByTestId("live-link")).toHaveAttribute("data-stream", "degraded");
    await expect(page.getByTestId("live-link")).toContainText("some events not shown");
  });

  test("a good event still redraws the page, and a dropped one leaves the stream up", async ({ page, scenario }) => {
    await page.goto("/today");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await emit("denied");
    await emit("not_json");
    await scenario("stale");
    await emit("order");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    expect(await page.content()).not.toContain(MARK);
  });

  test("when the browser goes away, the console closes its stream to the api", async ({ page }) => {
    await page.goto("/engineering");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    // One stream: this page's. The pages of the tests before this one are gone, and so are their streams.
    await expect.poll(streamClients).toBe(1);
    await page.goto("about:blank");
    await expect.poll(streamClients).toBe(0);
  });
});
