import AxeBuilder from "@axe-core/playwright";
import { expect, request as pwRequest, test as base, type Page } from "@playwright/test";

const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8100}`;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** Every test fails on any response of 500 or above, from any request the page makes. */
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
      if (r.status() >= 500) bad.push(`${r.status()} ${new URL(r.url()).pathname}`);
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

/** Has the mock api write one event to its stream: a real-shaped snapshot, or the `kind` named (test/mock-api/server.ts). */
export async function emit(kind = "snapshot"): Promise<void> {
  const ctx = await pwRequest.newContext();
  await ctx.get(`${API}/__emit?kind=${kind}`);
  await ctx.dispose();
}

export async function mockLog(): Promise<{ method: string; path: string; headers: Record<string, string>; body: string }[]> {
  const ctx = await pwRequest.newContext();
  const r = await ctx.get(`${API}/__log`);
  const j = await r.json();
  await ctx.dispose();
  return j;
}

export const PAGES = ["/", "/options", "/live", "/risk", "/calendar", "/readiness", "/gap-hunter", "/trades", "/tca", "/drift", "/research", "/operations", "/host", "/engineering"] as const;

/** How many streams the mock api holds open now. */
export async function streamClients(): Promise<number> {
  const ctx = await pwRequest.newContext();
  const r = await ctx.get(`${API}/__clients`);
  const j = (await r.json()) as { clients: number };
  await ctx.dispose();
  return j.clients;
}
