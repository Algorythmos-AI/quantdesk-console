import type { Page } from "@playwright/test";
import { expect, mockLog, test } from "./fixtures";

// Failure matrix, "console tab offline": the browser loses its network while the owner has the desk open. The page
// must say it is stale within a bounded time and never show its last figures as current, keep the kill buttons on
// screen and refuse a control call it cannot deliver, in words, rather than holding it to send later; and once the
// network is back, catch up by itself and take the stale marks away.

/** The stream's own silence limit (live-link.tsx SILENT_AFTER_S) and a few seconds more. */
const STALE_BOUND_MS = 50_000;

const posts = async () => (await mockLog()).filter((l) => l.method === "POST").length;

/** The header says live updates are on again, with the page's clock run on so its timers can act. */
async function healed(page: Page): Promise<void> {
  await expect(async () => {
    await page.clock.runFor(2000);
    await expect(page.getByTestId("live-link")).toContainText("Live updates on", { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
}

test.describe("console tab offline", () => {
  test("the desk says it is stale at once, its ages count on, the open P&L is never drawn as current, and it heals by itself", async ({ page, context, scenario }) => {
    await scenario("options_trade");
    await page.clock.install();
    await page.goto("/options");
    const link = page.getByTestId("live-link");
    const positions = page.getByTestId("positions");
    const note = positions.getByTestId("live-note");
    const pnl = positions.getByTestId("option-position-row").first().getByTestId("open-pnl");
    await expect(link).toContainText("Live updates on");
    await expect(link).not.toHaveAttribute("data-refreshing", "");
    await expect(pnl.locator("[data-mark]")).toHaveAttribute("data-mark", "current");
    await expect(note).not.toHaveAttribute("data-late", "");

    await context.setOffline(true);

    // At once, not after the stream's silence limit: the header says the browser is offline, and the live rows say
    // that nothing reaches them.
    await expect(link).toHaveAttribute("data-stream", "offline");
    await expect(link).toContainText("Offline");
    await expect(note).toHaveAttribute("data-quiet", "");
    await expect(note).toHaveAttribute("data-late", "");
    await expect(positions.locator("[data-live-rows]")).toHaveAttribute("data-live-rows", "late");

    // Within the bound: the page is still the console (a refresh that cannot reach it does not swap it for the
    // browser's error page), the ages go on counting, and the open P&L is no longer drawn as a current figure.
    await page.clock.runFor(STALE_BOUND_MS);
    await expect(page.getByTestId("desk-banner")).toBeVisible();
    await expect(note).toContainText(/read (4\d|5\d) s ago/);
    await expect(pnl.locator("[data-mark]")).toHaveAttribute("data-mark", "old");
    await expect(pnl).toContainText("old mark");
    await expect(link).toHaveAttribute("data-stream", "offline");

    // Back online: the stream is opened again and the page read again by themselves, and the stale marks go.
    await context.setOffline(false);
    await healed(page);
    await expect(async () => {
      await page.clock.runFor(2000);
      await expect(note).not.toHaveAttribute("data-late", "", { timeout: 1000 });
      await expect(pnl.locator("[data-mark]")).toHaveAttribute("data-mark", "current", { timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await expect(note).not.toHaveAttribute("data-quiet", "");
    await expect(positions.locator("[data-live-rows]")).toHaveAttribute("data-live-rows", "current");
  });

  test("the kills stay on screen; one that cannot leave the browser is refused in words and not sent later; once back online a kill goes through", async ({ page, context }) => {
    await page.clock.install();
    await page.goto("/live");
    const link = page.getByTestId("live-link");
    const note = page.getByTestId("engine-gap_hunter").getByTestId("live-note");
    await expect(link).toContainText("Live updates on");
    await expect(page.getByTestId("position-row")).toHaveCount(1);
    await expect(link).not.toHaveAttribute("data-refreshing", "");
    const before = await posts();

    await context.setOffline(true);
    await expect(link).toHaveAttribute("data-stream", "offline");
    await expect(note).toHaveAttribute("data-late", "");
    // Past a timed refresh, and past the stream's silence limit: still the console, with its kills.
    await page.clock.runFor(STALE_BOUND_MS);
    const kill = page.getByRole("button", { name: /^Kill 1/ });
    await expect(kill).toBeVisible();
    await expect(kill).toBeEnabled();
    await expect(page.getByRole("button", { name: /^Kill 3/ })).toBeEnabled();

    // A kill that cannot leave the browser is refused, in words that say nothing was sent; it is not held to be sent
    // later.
    await kill.click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    const result = page.getByTestId("control-result");
    await expect(result).toContainText("Not sent");
    await expect(result).toContainText("This browser is offline, so the call was not sent and nothing changed");
    await expect(result).not.toContainText("Done and audited");
    // The page is still the console after the refusal, and the kills are still there.
    await expect(kill).toBeEnabled();
    expect(await posts()).toBe(before);

    await context.setOffline(false);
    await healed(page);
    await expect(async () => {
      await page.clock.runFor(2000);
      await expect(note).not.toHaveAttribute("data-late", "", { timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    // The refused kill was not sent when the network came back, and the desk is not killed.
    expect(await posts()).toBe(before);
    await expect(page.getByTestId("desk-banner")).not.toHaveAttribute("data-state", "kill");
    await expect(result).toContainText("Not sent");

    // A kill sent now goes through, and takes the place of the refused one's line.
    await kill.click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(result).toContainText("Done and audited");
    await expect(result).not.toContainText("Not sent");
    expect(await posts()).toBe(before + 1);
  });
});
