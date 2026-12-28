import AxeBuilder from "@axe-core/playwright";
import { expect, request as pwRequest, test as base, type Page } from "@playwright/test";
import { nyInstant } from "../../src/lib/ny";

const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8100}`;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** Paths a test answers itself with an error status on purpose (`allowServerErrors`). */
const allowed = new WeakMap<Page, Set<string>>();
/** The test itself answers `path` with a 5xx (an edge error page, say): those answers do not fail it. */
export function allowServerErrors(page: Page, path: string): void {
  const set = allowed.get(page) ?? new Set<string>();
  set.add(path);
  allowed.set(page, set);
}

/** Every test fails on any response of 500 or above, from any request the page makes, but those it answers itself. */
export const test = base.extend<{ scenario: (name: string) => Promise<void> }>({
  page: async ({ page }, run) => {
    const bad: string[] = [];
    const errors: string[] = [];
    // Every test starts from the seeded desk, whatever the one before it did to the mock api.
    const reset = await pwRequest.newContext();
    await reset.post(`${API}/__reset`);
    await reset.dispose();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      const path = new URL(r.url()).pathname;
      if (r.status() >= 500 && !allowed.get(page)?.has(path)) bad.push(`${r.status()} ${path}`);
    });
    await run(page);
    expect(errors, "an uncaught error in the page").toEqual([]);
    expect(bad, "a server error response").toEqual([]);
  },
  scenario: async ({}, run) => {
    const ctx = await pwRequest.newContext();
    await run(async (name) => {
      await ctx.post(`${API}/__scenario`, { data: { scenario: name } });
    });
    await ctx.post(`${API}/__reset`);
    await ctx.dispose();
  },
});
export { expect };

export async function scan(page: Page): Promise<string[]> {
  await page.waitForFunction(() => document.title.trim().length > 0);
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return violations.map((v) => `${v.id} x${v.nodes.length}: ${v.nodes[0]?.target.join(" ") ?? ""}`);
}

/**
 * The element the owner sees, which must be the only one of its name on screen. React keeps a part of the page that has
 * just arrived in a hidden box at the end of the document for a moment before it shows it; when the page is drawn anew
 * inside that moment, the same part is there twice, once unseen.
 */
export const seen = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

const nyDayNow = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(Date.now());

/**
 * Holds the browser's wall clock at `hh:mm` New York of today. Call it before the page is opened. Timers still run;
 * only the wall clock stands still. The console's ages compare the browser's clocks with themselves, not with the server's.
 */
export async function newYorkClock(page: Page, hh: number, mm = 0): Promise<void> {
  await page.clock.setFixedTime(nyInstant(nyDayNow(), hh, mm));
}

/**
 * For a test that arms for four hours. The arm form refuses an arming that would end after 16:30 New York on the
 * browser's clock, so such a test cannot depend on the hour CI runs at. Before noon in New York the real clock is
 * left alone; from noon on the browser is held at 10:00 New York of today, which is then behind the real clock, so
 * the arming the mock api records (four hours on its own clock) is still ahead of everything the browser counts.
 */
export async function newYorkMorning(page: Page): Promise<void> {
  if (Date.now() >= nyInstant(nyDayNow(), 12, 0)) await newYorkClock(page, 10);
}

/** Has the mock api write one event to its stream: a real-shaped snapshot, or the `kind` named (test/mock-api/server.ts). */
export async function emit(kind = "snapshot"): Promise<void> {
  const ctx = await pwRequest.newContext();
  await ctx.get(`${API}/__emit?kind=${kind}`);
  await ctx.dispose();
}

/** Has the mock api journal order events and write them to its stream; or write an earlier frame again (`replay`). */
export async function emitOrders(o: { engine?: string; event?: string; n?: number; unsent?: boolean; replay?: number }): Promise<void> {
  const ctx = await pwRequest.newContext();
  const q = new URLSearchParams();
  if (o.engine) q.set("engine", o.engine);
  if (o.event) q.set("event", o.event);
  if (o.n) q.set("n", String(o.n));
  if (o.unsent) q.set("unsent", "1");
  if (o.replay) q.set("replay", String(o.replay));
  await ctx.get(`${API}/__orders?${q}`);
  await ctx.dispose();
}

/** Makes the mock api's stream say nothing at all (open, and dead), or lets it speak again. */
export async function streamQuiet(on: boolean): Promise<void> {
  const ctx = await pwRequest.newContext();
  await ctx.get(`${API}/__stream?quiet=${on ? 1 : 0}`);
  await ctx.dispose();
}

/** Puts the mock api's stream cursor back to `to`: the next event it writes is numbered from there. */
export async function streamRewind(to: number): Promise<void> {
  const ctx = await pwRequest.newContext();
  await ctx.get(`${API}/__stream?rewind=${to}`);
  await ctx.dispose();
}

export async function mockLog(): Promise<{ method: string; path: string; headers: Record<string, string>; body: string }[]> {
  const ctx = await pwRequest.newContext();
  const r = await ctx.get(`${API}/__log`);
  const j = await r.json();
  await ctx.dispose();
  return j;
}

export const PAGES = ["/", "/radar", "/last-night", "/today", "/options", "/live", "/switch", "/risk", "/calendar", "/readiness", "/gap-hunter", "/trades", "/tca", "/drift", "/research", "/operations", "/host", "/engineering"] as const;

/** How many streams the mock api holds open now. */
export async function streamClients(): Promise<number> {
  const ctx = await pwRequest.newContext();
  const r = await ctx.get(`${API}/__clients`);
  const j = (await r.json()) as { clients: number };
  await ctx.dispose();
  return j.clients;
}
