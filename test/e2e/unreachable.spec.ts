import type { Page, Route } from "@playwright/test";
import { expect, mockLog, test } from "./fixtures";

// Failure matrix, "console tab offline", second half: the browser says it is online, but the console cannot be
// reached (a captive network, a dropped tunnel). The page is never swapped for the browser's error page: the refresh
// asks the console first and skips the draw when it gets no answer, a draw already on its way when the network goes
// is not allowed to load the page anew, and a tab or a retry says it stays on this page. The kills stay on screen.

/** Past five timed refreshes and the stream's silence limit. */
const CUT_MS = 50_000;

const posts = async () => (await mockLog()).filter((l) => l.method === "POST").length;

/** Every request the page makes to the console fails, as on a network that has gone: documents, draws, reads, the stream, the controls. */
async function cut(page: Page, baseURL: string): Promise<void> {
  const origin = new URL(baseURL).origin;
  await page.route((u) => u.origin === origin, (r) => r.abort("internetdisconnected"));
}
const restore = (page: Page) => page.unrouteAll({ behavior: "ignoreErrors" });

async function healed(page: Page): Promise<void> {
  await expect(async () => {
    await page.clock.runFor(2000);
    await expect(page.getByTestId("live-link")).toContainText("Live updates on", { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
}

test.describe("console unreachable, browser online", () => {
  test("the page stays with its kills, says it cannot reach the console, refuses to leave, and heals", async ({ page, baseURL }) => {
    await page.clock.install();
    await page.goto("/live");
    const link = page.getByTestId("live-link");
    const note = page.getByTestId("engine-gap_hunter").getByTestId("live-note");
    await expect(link).toContainText("Live updates on");
    await expect(page.getByTestId("position-row")).toHaveCount(1);
    await expect(link).not.toHaveAttribute("data-refreshing", "");
    const before = await posts();

    await cut(page, baseURL!);
    await page.clock.runFor(CUT_MS);

    // Still the console, with its kills; the header says the console cannot be reached, and the rows are late.
    await expect(page.getByTestId("desk-banner")).toBeVisible();
    await expect(page).toHaveURL(/\/live$/);
    await expect(link).toHaveAttribute("data-stream", "unreachable");
    await expect(link).toContainText("Cannot reach the console");
    await expect(note).toHaveAttribute("data-late", "");
    await expect(note).toHaveAttribute("data-quiet", "");
    const kill = page.getByRole("button", { name: /^Kill 1/ });
    await expect(kill).toBeVisible();
    await expect(kill).toBeEnabled();

    // A tab does not lead to an error page: the page stays, and says so.
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Risk" }).click();
    await expect(page.getByTestId("stay-notice")).toContainText("Cannot reach the console; staying on this page");
    await page.clock.runFor(2000);
    await expect(page).toHaveURL(/\/live$/);
    await expect(page.getByTestId("desk-banner")).toBeVisible();

    // A kill whose call got no answer at all: whether it left the browser is not known, and the words say exactly that.
    await kill.click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    const result = page.getByTestId("control-result");
    await expect(result).toContainText("Not sent or not confirmed");
    await expect(result).toContainText("The console could not be reached: no answer came back, and this browser cannot tell whether the call left it");
    expect(await posts()).toBe(before);
    await expect(page.getByTestId("desk-banner")).toBeVisible();

    // The console answers again: the page heals by itself.
    await restore(page);
    await healed(page);
    await expect(async () => {
      await page.clock.runFor(2000);
      await expect(note).not.toHaveAttribute("data-late", "", { timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByTestId("stay-notice")).toHaveCount(0);
    await kill.click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(result).toContainText("Done and audited");
  });

  test("a draw already on its way when the console goes does not load the page anew into an error page", async ({ page, baseURL }) => {
    await page.clock.install();
    await page.goto("/live");
    const link = page.getByTestId("live-link");
    await expect(link).toContainText("Live updates on");
    await expect(link).not.toHaveAttribute("data-refreshing", "");
    // The next draw is held on its way.
    const held: Route[] = [];
    await page.route(/_rsc=/, (r) => void held.push(r));
    await page.clock.runFor(11_000);
    await expect.poll(() => held.length).toBeGreaterThan(0);
    // Now the console is gone, and the draw on its way fails.
    await cut(page, baseURL!);
    for (const r of held) await r.abort("internetdisconnected").catch(() => undefined);
    await page.clock.runFor(3000);
    await expect(page.getByTestId("stay-notice")).toContainText("Cannot reach the console; staying on this page");
    await expect(page).toHaveURL(/\/live$/);
    await expect(page.getByTestId("desk-banner")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeVisible();
    // And no later timed refresh does it either.
    await page.clock.runFor(30_000);
    await expect(page.getByTestId("desk-banner")).toBeVisible();
    await expect(link).toHaveAttribute("data-stream", "unreachable");
    await restore(page);
    await healed(page);
  });
});

test.describe("signed out of Access", () => {
  test("an expired sign-in is said as signed out, never as cannot reach, and the reload button loads the page anew", async ({ page }) => {
    await page.clock.install();
    await page.goto("/live");
    const link = page.getByTestId("live-link");
    await expect(link).toContainText("Live updates on");
    await expect(link).not.toHaveAttribute("data-refreshing", "");
    // Access answers the console's health route with its sign-in page elsewhere, as it does once the session has expired.
    await page.route("**/api/livez", (r) => r.fulfill({ status: 302, headers: { location: "https://desk-team.cloudflareaccess.com/cdn-cgi/access/login/console" } }));
    await page.clock.runFor(11_000);
    await expect(link).toHaveAttribute("data-stream", "signed_out");
    await expect(link).toContainText("Signed out: reload to sign in");
    await expect(link).not.toContainText("Cannot reach");
    // Still the console, with its kills, and the rows say nothing reaches them.
    await page.clock.runFor(30_000);
    await expect(page.getByTestId("desk-banner")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeVisible();
    await expect(page.getByTestId("engine-gap_hunter").getByTestId("live-note")).toHaveAttribute("data-late", "");
    // The button does a full reload: a mark set on this page is gone afterwards.
    await page.evaluate(() => ((window as unknown as { __before?: number }).__before = 1));
    await page.unroute("**/api/livez");
    await page.getByRole("button", { name: "Reload to sign in" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __before?: number }).__before ?? null)).toBeNull();
    await expect(page.getByTestId("desk-banner")).toBeVisible();
  });
});
