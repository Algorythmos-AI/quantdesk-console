import type { Page } from "@playwright/test";
import { expect, PAGES, test } from "../e2e/fixtures";
import { autoAnswer } from "../mock-api/auto";
import { VISUAL_AT } from "../../playwright.visual.config";

// Every page as the owner sees it, on a phone and on a desktop, compared pixel for pixel with a picture made in CI.
// A change to how any page looks fails here until its pictures are made again on purpose.
//
// The pictures are made only in CI's Playwright image (Linux), never on a laptop. After an intended change of the UI:
//   1. push it: the `test` job fails here, makes every picture again in the same image (--update-snapshots=all) and
//      uploads the artifact "visual": the diffs (test-results/visual) and the pictures made (test/visual/pictures);
//   2. look at every diff, then `gh run download <run id> -n visual -D <folder>` and copy
//      <folder>/test/visual/pictures over test/visual/pictures;
//   3. commit the pictures with the change, so the review sees both.
// A change of the committed readiness checklist (src/data/readiness.json) changes its pictures too.
// Run anywhere but CI (`pnpm test:visual`), the run writes and compares its own pictures (*-local.png, ignored).

const AT = Date.parse(VISUAL_AT);
const nyDay = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(ms);

/**
 * Opens `path` with both of the browser's clocks standing still at the instant the console and the mock api read, so
 * every age the page counts (on both clocks, freshness.ts) stays at its first value. Timers still run: React reveals
 * streamed panes on one, and a paused timer would keep them on "being read" for ever.
 */
async function open(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(AT);
  await page.addInitScript(() => {
    const at = performance.now();
    performance.now = () => at;
  });
  await page.goto(path);
  await page.waitForFunction(() => document.title.trim().length > 0);
  // Every streamed pane has arrived: no pane still says it is being read.
  await expect(page.getByText(/: being read\./)).toHaveCount(0);
  // The environment in the strip has its answer (D-032): a picture never catches it before the read.
  await expect(page.locator('[data-testid="desk-env"][data-read="true"]')).toHaveCount(1);
  await page.evaluate(() => document.fonts.ready);
  // The console drew the page at the frozen instant, not at today's date: a run whose server clock was not frozen
  // would pass on the day its pictures were made and fail on every day after.
  const days = await page.locator("time[datetime]").evaluateAll((els) => els.map((e) => e.getAttribute("datetime") ?? ""));
  // On the frozen day itself the real today and the frozen one are the same date, and the check can tell nothing apart.
  const today = nyDay(Date.now());
  if (today !== nyDay(AT)) expect(days.filter((d) => d.startsWith(today)), "a time drawn at the real today, not at the frozen instant").toEqual([]);
}

async function shot(page: Page, name: string): Promise<void> {
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
}

const nameOf = (path: string) => (path === "/" ? "home" : path.slice(1));

test.describe("every page on the seeded desk", () => {
  for (const path of PAGES) {
    test(`${path}`, async ({ page }) => {
      await open(page, path);
      await shot(page, nameOf(path));
    });
  }
});

test("Home with the night's dollars known", async ({ page, scenario }) => {
  await scenario("trades_priced");
  await open(page, "/");
  // One trade closed on the Tuesday, one on the Monday of that week.
  await expect(page.getByTestId("home-money-figure")).toHaveText("Made US$0.20");
  await expect(page.getByTestId("home-money-week")).toHaveText("That week so far: Made US$1.25, 2 trades.");
  await shot(page, "home-money");
});

test("the scorecard with enough trades to start judging", async ({ page, scenario }) => {
  await scenario("scorecard");
  await open(page, "/trades");
  await expect(page.getByTestId("score-verdict")).toHaveText("Making money so far, not proven");
  await shot(page, "trades-scorecard");
});

test("the night's story with trades, an order that bought nothing and refusals", async ({ page, scenario }) => {
  await scenario("night_story");
  await open(page, "/last-night");
  await expect(page.getByTestId("story-bought")).toHaveCount(2);
  await shot(page, "last-night-story");
});

test("Home while a session runs and a held position has no stop", async ({ page, scenario }) => {
  await scenario("unprotected");
  await open(page, "/");
  await expect(page.getByTestId("morning-verdict")).toHaveAttribute("data-verdict", "red");
  await expect(page.getByTestId("morning-verdict")).toContainText("1 position without a stop at the broker now");
  await shot(page, "home-unprotected");
});

test("the clocks stand at the frozen instant", async ({ page }) => {
  await open(page, "/calendar");
  await expect(page.getByTestId("ny-clock").first()).toHaveText(/^11:00 New York$/);
  await expect(page.locator('[data-testid="calendar-week"] li[aria-current="date"]')).toContainText(nyDay(AT).slice(5));
});

// What rule 7 is there to protect: a desk that is not all clear says so, in words and icons, not by colour alone.
test.describe("Today when the desk is not all clear", () => {
  for (const name of ["latched", "unprotected", "stale", "down"]) {
    test(name, async ({ page, scenario }) => {
      await scenario(name);
      await open(page, "/today");
      await shot(page, `today-${name}`);
    });
  }
});

// D-032: the environment in the strip, and the arm dialog in each of its three states.
test.describe("the environment", () => {
  for (const name of ["env_paper", "env_v1"]) {
    test(`strip ${name}`, async ({ page, scenario }) => {
      await scenario(name);
      await open(page, "/today");
      await shot(page, `today-${name.replace("_", "-")}`);
    });
  }
  for (const [name, account] of [["default", "live-main"], ["env_paper", "paper-main"], ["env_v1", "live-main"]] as const) {
    test(`arm dialog ${name}`, async ({ page, scenario }) => {
      await scenario(name);
      await open(page, "/live");
      await page.getByRole("button", { name: "Arm…", exact: true }).click();
      const dlg = page.getByRole("dialog");
      await dlg.getByLabel("Account").selectOption(account);
      await expect(dlg).toHaveScreenshot(`arm-dialog-${name.replace("_", "-")}.png`);
    });
  }
});

// The switch on the PAPER account: automatic arming suspended over a yes in force, a yes the order service has not
// answered, one it still calls suspended, and what the owner agrees to before he types the code. The figures are
// invented, and every time is counted from the frozen instant.
test.describe("the switch on the PAPER account", () => {
  const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8100}`;
  const at = (agoS: number) => new Date(AT - agoS * 1000).toISOString();
  const FIGURES = { budgets: [{ engine: "options_clone", usd: 70 }], per_trade_max_loss_usd: 5, per_day_max_loss_usd: 15, per_week_max_loss_usd: 40, max_positions: 2, max_gross_usd: 90 };

  test("suspended", async ({ page, scenario, request }) => {
    await scenario("env_paper");
    const given = { granted: true, granted_at: at(86_400), grant_figures: FIGURES, grant_figures_sha256: "ab".repeat(32), figures_match: true, figures_checked_at: at(3600) };
    await request.post(`${API}/__auto`, { data: { auto: autoAnswer(given, { state: "suspended", reason_code: "RECONCILE_MISMATCH", since: at(3600), reported_at: at(20) }) } });
    await open(page, "/switch");
    await expect(page.getByTestId("switch-sentence")).toContainText("Suspended since");
    await shot(page, "switch-suspended");
  });

  test("a yes the order service has not answered", async ({ page, scenario, request }) => {
    await scenario("env_paper");
    const given = { granted: true, granted_at: at(30), grant_figures: FIGURES, grant_figures_sha256: "ab".repeat(32), figures_match: true, figures_checked_at: at(10) };
    // Its last report came in before the yes.
    await request.post(`${API}/__auto`, { data: { auto: autoAnswer(given, { state: "on", reported_at: at(50) }) } });
    await open(page, "/switch");
    await expect(page.getByTestId("switch-sentence")).toContainText("Your yes is in, but the order service has not answered it yet");
    await shot(page, "switch-unanswered");
  });

  test("still suspended in the first minutes after a yes", async ({ page, scenario, request }) => {
    await scenario("env_paper");
    const given = { granted: true, granted_at: at(60), grant_figures: FIGURES, grant_figures_sha256: "ab".repeat(32), figures_match: true, figures_checked_at: at(10) };
    // The stop is an hour old, and a report from after the yes still says it.
    await request.post(`${API}/__auto`, { data: { auto: autoAnswer(given, { state: "suspended", reason_code: "RECONCILE_MISMATCH", since: at(3600), reported_at: at(20) }) } });
    await open(page, "/switch");
    await expect(page.getByTestId("switch-sentence")).toContainText("The order service has reported since your yes and still says so");
    await shot(page, "switch-still-suspended");
  });

  test("the review before a yes is given", async ({ page, scenario, request }) => {
    await scenario("env_paper");
    await request.post(`${API}/__auto`, { data: { auto: autoAnswer({}, { reported_at: at(20) }) } });
    await open(page, "/switch");
    await page.getByTestId("give-open").click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Account").selectOption("paper-main");
    await dlg.getByLabel("Budget, options clone (US$)").fill("70");
    await dlg.getByLabel("Most it may lose on one trade (US$)").fill("5");
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("15");
    await dlg.getByLabel("Most it may lose in a week (US$)").fill("40");
    await dlg.getByLabel("Most positions at once").fill("2");
    await dlg.getByLabel("Most gross exposure (US$)").fill("90");
    await dlg.getByRole("button", { name: "Review", exact: true }).click();
    await expect(dlg.getByTestId("give-review")).toBeVisible();
    await expect(dlg).toHaveScreenshot("switch-review-dialog.png");
  });
});

test.describe("dark", () => {
  test.use({ colorScheme: "dark" });
  for (const path of ["/", "/last-night", "/today", "/live", "/options"]) {
    test(`${path}`, async ({ page }) => {
      await open(page, path);
      await shot(page, `${nameOf(path)}-dark`);
    });
  }
});
