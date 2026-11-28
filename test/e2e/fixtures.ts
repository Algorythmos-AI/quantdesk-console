import AxeBuilder from "@axe-core/playwright";
import { expect, request as pwRequest, test as base, type Page } from "@playwright/test";

const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8100}`;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** Every test fails on any response of 500 or above, from any request the page makes. */
export const test = base.extend<{ scenario: (name: string) => Promise<void> }>({
  page: async ({ page }, use) => {
    const bad: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 500) bad.push(`${r.status()} ${new URL(r.url()).pathname}`);
    });
    await use(page);
    expect(errors, "an uncaught error in the page").toEqual([]);
    expect(bad, "a server error response").toEqual([]);
  },
  scenario: async ({}, use) => {
    const ctx = await pwRequest.newContext();
    await use(async (name) => {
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

export async function mockLog(): Promise<{ method: string; path: string; headers: Record<string, string>; body: string }[]> {
  const ctx = await pwRequest.newContext();
  const r = await ctx.get(`${API}/__log`);
  const j = await r.json();
  await ctx.dispose();
  return j;
}

export const PAGES = ["/", "/live", "/gap-hunter", "/options", "/trades", "/tca", "/drift", "/research", "/operations", "/host", "/engineering"] as const;
