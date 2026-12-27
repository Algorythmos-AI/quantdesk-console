import { existsSync, readFileSync } from "node:fs";
import { request as pwRequest, type Page } from "@playwright/test";
import { autoAnswer } from "../mock-api/auto";
import { expect, mockLog, scan, seen, test } from "./fixtures";

// The switch: the one place where the owner gives or withdraws his standing yes for automatic arming. The state is the
// api's own (`auto` of the control state), never guessed; giving needs the one-time code, withdrawing needs none and
// works in every state. Everything here is invented: the figures, the times and the codes.
const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8100}`;
/** The mock api's one-time code (test/mock-api/server.ts), and one it refuses. */
const RIGHT = "246810";
const WRONG = "135791";
const FIGURES = { budgets: [{ engine: "options_clone", usd: 70 }], per_trade_max_loss_usd: 5, per_day_max_loss_usd: 15, per_week_max_loss_usd: 40, max_positions: 2, max_gross_usd: 90 };
const at = (agoS: number) => new Date(Date.now() - agoS * 1000).toISOString();
const sw = (state: string, over: Record<string, unknown> = {}) => ({ state, reason_code: null, since: null, reported_at: at(20), ended_by: null, ...over });
/** A standing yes given a day ago, and the server's check of its limits an hour ago. */
const given = () => ({ granted: true, granted_at: at(86_400), grant_figures: FIGURES, grant_figures_sha256: "ab".repeat(32), figures_match: true, figures_checked_at: at(3600) });
const AUTO = {
  on: () => autoAnswer(given(), sw("on")),
  off: () => autoAnswer({}, sw("off")),
  suspended: () => autoAnswer(given(), sw("suspended", { reason_code: "RECONCILE_MISMATCH", since: at(3600) })),
  not_known: () => autoAnswer({ ...given(), figures_match: null, figures_checked_at: null }, sw("not_known", { reported_at: at(900) })),
} as const;

/** Sets the `auto` of the mock api's control state; null serves a state with none, as an api without the routes does. */
async function setAuto(auto: Record<string, unknown> | null): Promise<void> {
  const ctx = await pwRequest.newContext();
  await ctx.post(`${API}/__auto`, { data: { auto } });
  await ctx.dispose();
}

/** The order service's next report comes in at the mock api: what it said last, received now. */
async function reportComesIn(): Promise<void> {
  const ctx = await pwRequest.newContext();
  await ctx.post(`${API}/__auto_report`);
  await ctx.dispose();
}

const stateCard = (page: Page) => seen(page, "switch-state");
const result = (page: Page) => page.getByTestId("switch-result");
const posts = async (action: string) => (await mockLog()).filter((l) => l.method === "POST" && l.path === `/control/${action}`);

async function fillLimits(page: Page): Promise<void> {
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Account").selectOption("paper-main");
  await dlg.getByLabel("Budget, options clone (US$)").fill("70");
  await dlg.getByLabel("Most it may lose on one trade (US$)").fill("5");
  await dlg.getByLabel("Most it may lose in a day (US$)").fill("15");
  await dlg.getByLabel("Most it may lose in a week (US$)").fill("40");
  await dlg.getByLabel("Most positions at once").fill("2");
  await dlg.getByLabel("Most gross exposure (US$)").fill("90");
  await dlg.getByRole("button", { name: "Review", exact: true }).click();
}

test.describe("the state, in plain words", () => {
  const CASES: [string, (() => Record<string, unknown>) | null, RegExp][] = [
    ["on", AUTO.on, /Automatic arming is on\./],
    ["off", AUTO.off, /Automatic arming is off\./],
    ["suspended", AUTO.suspended, /Suspended since .+ Sydney \(.+ New York\) because the broker and the order service's records did not agree\. It stays suspended until the cause is fixed and you switch it on again\./],
    ["a yes not answered yet", () => autoAnswer({ ...given(), granted_at: at(30) }, sw("on", { reported_at: at(50) })), /Your yes is in, but the order service has not answered it yet: it has sent no report since\. Whether automatic arming is on is not known\. Look again in a few minutes\. Do not count on it being off\./],
    ["still suspended after a yes", () => autoAnswer({ ...given(), granted_at: at(60) }, sw("suspended", { reason_code: "RECONCILE_MISMATCH", since: at(3600), reported_at: at(20) })), /The order service has reported since your yes and still says so: .+ If it still says suspended 4 minutes after your yes, look at the cause: once it is fixed, give the yes again\. Meanwhile do not count on it being off\./],
    ["not_known", AUTO.not_known, /Not known: your yes stands, but the order service has not reported\. The desk may still arm itself\. To be sure it does not, switch it off here\./],
    ["an answer with no auto", null, /Not known: the api's answer does not say\. Do not count on it being off\./],
  ];
  for (const [name, auto, words] of CASES) {
    test(`${name}: said in words, with the withdrawal in reach`, async ({ page }) => {
      await setAuto(auto ? auto() : null);
      const res = await page.goto("/switch");
      expect(res?.status()).toBe(200);
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(stateCard(page)).toContainText(words);
      // Never colour alone: the state is a badge with an icon and a word.
      await expect(stateCard(page).locator('[data-slot="badge"]').first().locator("svg")).toHaveCount(1);
      if (name !== "on") await expect(stateCard(page).locator('[data-tone="good"]')).toHaveCount(0);
      await expect(page.getByTestId("withdraw-open")).toBeEnabled();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }

  test("a failed read is not known, never off and never on, and the withdrawal is still there", async ({ page, scenario }) => {
    await setAuto(AUTO.on());
    await scenario("down");
    await page.goto("/switch");
    await expect(stateCard(page)).toContainText("Not known: the state could not be read. Do not count on it being off.");
    await expect(stateCard(page)).not.toContainText("Automatic arming is on.");
    await expect(page.getByTestId("switch-limits")).toContainText("Matches the server: not known");
    await expect(page.getByTestId("withdraw-open")).toBeEnabled();
  });

  test("on is green only with figures that match the server", async ({ page }) => {
    await setAuto(AUTO.on());
    await page.goto("/switch");
    await expect(stateCard(page).locator('[data-slot="badge"]').first()).toHaveAttribute("data-tone", "good");
    await expect(page.getByTestId("switch-limits")).toContainText("Matches the server: yes");
    await expect(page.getByTestId("dollar-limits")).toContainText("US$15.00");
    await setAuto({ ...AUTO.on(), figures_match: false });
    await page.reload();
    await expect(stateCard(page)).toContainText("Limits differ");
    await expect(stateCard(page)).not.toContainText("Automatic arming is on");
    await expect(stateCard(page).locator('[data-tone="good"]')).toHaveCount(0);
    await expect(page.getByTestId("switch-limits")).toContainText("Matches the server: no");
    await expect(page.getByTestId("switch-limits")).toContainText("Your yes was given for other limits than the server holds now. If a fault stopped the desk, its cause must be fixed first. Then it must be given again.");
    await setAuto({ ...AUTO.on(), figures_match: null, figures_checked_at: null });
    await page.reload();
    await expect(stateCard(page)).toContainText("On, limits not checked");
    await expect(page.getByTestId("switch-limits")).toContainText("Matches the server: not checked yet");
    await expect(page.getByTestId("switch-match").locator('[data-tone="good"], [data-tone="bad"]')).toHaveCount(0);
    await expect(page.locator("main").locator('[data-tone="good"]')).toHaveCount(0);
    // A check from before the yes was given says nothing of it, whatever it found.
    for (const figures_match of [true, false]) {
      await setAuto({ ...AUTO.on(), figures_match, figures_checked_at: at(90_000) });
      await page.reload();
      await expect(stateCard(page)).toContainText("On, limits not checked");
      await expect(page.getByTestId("switch-match")).toContainText("Matches the server: not checked yet");
      await expect(page.getByTestId("switch-match")).toContainText("The server's last check was before you gave this yes.");
      await expect(page.locator("main").locator('[data-tone="good"], [data-tone="bad"]')).toHaveCount(0);
    }
  });

  test("off says what ended it and since when, and matches nothing", async ({ page }) => {
    await setAuto(autoAnswer({}, sw("off", { ended_by: { action: "disarm", reason: "RECONCILE_MISMATCH", ts: at(3600) } })));
    await page.goto("/switch");
    await expect(page.getByTestId("switch-sentence")).toHaveText(/^Off since .+ Sydney \(.+ New York\) because trading was disarmed: the broker and the order service's records did not agree\. It stays off until the cause is fixed and you switch it on again\.$/);
    await expect(page.getByTestId("switch-limits")).toContainText("No standing yes is in force, so it covers no limits.");
    await expect(page.getByTestId("switch-match")).toHaveCount(0);
  });

  test("a disarm while it is on turns it off, and the page says so in the api's own words", async ({ page }) => {
    await setAuto(AUTO.on());
    await page.goto("/switch");
    await expect(stateCard(page)).toContainText("Automatic arming is on.");
    const done = await page.evaluate(async () => (await fetch("/api/control/disarm", { method: "POST", headers: { "content-type": "application/json", "x-qd-console": "1" }, body: JSON.stringify({ account_ref: "live-main" }) })).status);
    expect(done).toBe(200);
    await page.reload();
    await expect(page.getByTestId("switch-sentence")).toHaveText(/^Off since .+ because trading was disarmed by the owner\. It stays off until you switch it on again\.$/);
  });

  test("a night whose arming was taken and let go since is not said to be armed now, on the page or in its strip", async ({ page, scenario }) => {
    await scenario("disarmed_holding");
    await setAuto({ ...AUTO.on(), outcome: "taken", night: { ny_date: "2026-12-01", attempted: true, refused: false, armed: false, taken: true, judged: true } });
    await page.goto("/switch");
    await expect(stateCard(page)).toContainText("Automatic arming is on.");
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "idle");
    await expect(page.getByTestId("desk-banner")).not.toContainText("Armed:");
    await expect(page.locator("main")).not.toContainText(/\barmed\b/i);
  });

  test("a reason code that is not in the list is said by its name", async ({ page }) => {
    await setAuto({ ...AUTO.suspended(), switch: sw("suspended", { reason_code: "SOMETHING_NEW", since: at(60) }) });
    await page.goto("/switch");
    await expect(stateCard(page)).toContainText("because code SOMETHING_NEW: not in the list yet.");
  });
});

test.describe("withdrawing", () => {
  for (const name of ["on", "off", "suspended", "not_known"] as const) {
    test(`from ${name}: one button, one confirm, no code`, async ({ page }) => {
      await setAuto(AUTO[name]());
      await page.goto("/switch");
      await page.getByTestId("withdraw-open").click();
      const dlg = page.getByRole("dialog");
      await expect(dlg).toContainText("It needs no code.");
      // The one account the control state lists is named, and said before it is sent.
      await expect(dlg).toContainText("on live-main");
      await expect(dlg.locator("input")).toHaveCount(0);
      await dlg.getByRole("button", { name: "Withdraw it", exact: true }).click();
      await expect(result(page)).toContainText("Accepted and audited");
      await expect(result(page)).toContainText("Withdraw");
      if (name === "off") await expect(result(page)).toContainText("No standing yes was in force.");
      // The state is the api's, read again: off only because the api now says off.
      await expect(stateCard(page)).toContainText("Automatic arming is off.");
      const sent = await posts("standing_revoke");
      expect(sent).toHaveLength(1);
      expect(sent[0]!.headers["x-qd-step-up"]).toBeUndefined();
      expect(JSON.parse(sent[0]!.body)).toEqual({ account_ref: "live-main" });
    });
  }

  test("with no auto in the answer, and after a read that failed: still sent, and no state is made up", async ({ page, scenario }) => {
    await page.goto("/switch");
    await expect(stateCard(page)).toContainText("Not known");
    await page.getByTestId("withdraw-open").click();
    await expect(page.getByRole("dialog")).toContainText("on live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Withdraw it", exact: true }).click();
    await expect(result(page)).toContainText("Accepted and audited");
    expect(await posts("standing_revoke")).toHaveLength(1);

    await scenario("down");
    await page.reload();
    await expect(stateCard(page)).toContainText("Not known: the state could not be read. Do not count on it being off.");
    await page.getByTestId("withdraw-open").click();
    const dlg = page.getByRole("dialog");
    // A page opened while nothing can be read knows no account: none is asked for, none is sent, and it is taken.
    await expect(dlg).toContainText("it ends every standing yes");
    await expect(dlg.locator("input, select")).toHaveCount(0);
    await dlg.getByRole("button", { name: "Withdraw it", exact: true }).click();
    await expect(result(page)).toContainText("Accepted and audited");
    const sent = await posts("standing_revoke");
    expect(sent.map((l) => JSON.parse(l.body))).toEqual([{ account_ref: "live-main" }, {}]);
    for (const l of sent) expect(l.headers["x-qd-step-up"]).toBeUndefined();
    // The api's answer was "accepted", and the state still could not be read: it stays not known.
    await expect(stateCard(page)).toContainText("Not known: the state could not be read. Do not count on it being off.");
    await expect(stateCard(page)).not.toContainText("Automatic arming is off.");
  });

  test("a read that fails while the page is open does not take the account away", async ({ page, scenario }) => {
    await setAuto(AUTO.on());
    await page.goto("/switch");
    await expect(stateCard(page)).toContainText("Automatic arming is on.");
    await scenario("down");
    // The page's own timed draw brings the failed read.
    await expect(stateCard(page)).toContainText("Not known: the state could not be read. Do not count on it being off.", { timeout: 25_000 });
    await page.getByTestId("withdraw-open").click();
    await expect(page.getByRole("dialog")).toContainText("on live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Withdraw it", exact: true }).click();
    await expect(result(page)).toContainText("Accepted and audited");
    expect((await posts("standing_revoke")).map((l) => JSON.parse(l.body))).toEqual([{ account_ref: "live-main" }]);
  });

  test("a refusal is said as one, with the reason", async ({ page }) => {
    await setAuto(AUTO.on());
    await page.goto("/switch");
    await page.route("**/api/control/standing_revoke", (r) => r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "NOT_FOUND", codes: ["NOT_FOUND"] }) }));
    await page.getByTestId("withdraw-open").click();
    await page.getByRole("dialog").getByRole("button", { name: "Withdraw it", exact: true }).click();
    await expect(result(page)).toContainText("Refused");
    await expect(result(page)).toContainText("Nothing changed. Why: the api does not have this control yet (NOT_FOUND).");
    await expect(stateCard(page)).toContainText("Automatic arming is on.");
  });
});

test.describe("giving", () => {
  test("the code goes in its header only: never in an address, a body, a log or the page, and the field is emptied", async ({ page, scenario }) => {
    await scenario("env_paper");
    await setAuto(AUTO.off());
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.goto("/switch");
    await expect(stateCard(page)).toContainText("Automatic arming is off.");

    // A wrong code first: refused, with the reason, and nothing changes.
    await page.getByTestId("give-open").click();
    const dlg = page.getByRole("dialog");
    await fillLimits(page);
    for (const s of ["PAPER", "arms itself each trading day", "every check is green", "one contract and one trade", "US$15.00"]) await expect(dlg.getByTestId("give-review")).toContainText(s);
    await dlg.getByLabel(/One-time step-up code/).fill(WRONG);
    await dlg.getByRole("button", { name: "Give the standing yes", exact: true }).click();
    await expect(result(page)).toContainText("Refused");
    await expect(result(page)).toContainText("Nothing changed. Why: the one-time code was not right (STEP_UP_INVALID).");
    await expect(stateCard(page)).toContainText("Automatic arming is off.");

    // The dialog opens again with no code in it, and no account picked.
    await page.getByTestId("give-open").click();
    await expect(dlg.getByLabel("Account")).toHaveValue("");
    await fillLimits(page);
    await expect(dlg.getByLabel(/One-time step-up code/)).toHaveValue("");
    await dlg.getByLabel(/One-time step-up code/).fill(RIGHT);
    await dlg.getByRole("button", { name: "Give the standing yes", exact: true }).click();
    await expect(result(page)).toContainText("Accepted and audited");
    // The api took the yes; the order service has not reported since. Neither the answer nor the page says on.
    await expect(page.getByTestId("switch-not-on-yet")).toHaveText("This alone does not switch it on: the order service has to answer your yes first. It is on only when the state on this page says so: look again in a few minutes.");
    await expect(stateCard(page)).toContainText("Yes in, not answered yet");
    await expect(stateCard(page)).toContainText("Your yes is in, but the order service has not answered it yet");
    await expect(stateCard(page)).not.toContainText("Automatic arming is on.");
    await expect(page.getByTestId("dollar-limits")).toContainText("US$40.00");
    // The server's last check is older than a yes given now: it says nothing of it until the next one.
    await expect(page.getByTestId("switch-limits")).toContainText("Matches the server: not checked yet");

    // Where the codes went.
    const sent = await posts("standing_grant");
    expect(sent.map((s) => s.headers["x-qd-step-up"])).toEqual([WRONG, RIGHT]);
    for (const s of sent) {
      expect(JSON.parse(s.body)).toEqual({ account_ref: "paper-main", env: "paper", ...FIGURES });
      expect(s.path).toBe("/control/standing_grant");
    }
    for (const code of [WRONG, RIGHT]) {
      expect(urls.filter((u) => u.includes(code))).toEqual([]);
      expect((await mockLog()).filter((l) => l.path.includes(code) || l.body.includes(code))).toEqual([]);
      expect(await page.content()).not.toContain(code);
      const log = process.env.E2E_SERVER_LOG;
      expect(log !== undefined && existsSync(log), "the console's own log is there to be read").toBe(true);
      expect(readFileSync(log!, "utf8")).not.toContain(code);
    }
    for (const store of await page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.cookie])) {
      expect(store).not.toContain(RIGHT);
      expect(store).not.toContain(WRONG);
    }
    // A report of the order service comes in after the yes: only now does the page say on.
    await reportComesIn();
    await page.reload();
    await expect(stateCard(page)).toContainText("Automatic arming is on.");
    await expect(stateCard(page)).not.toContainText("Yes in, not answered yet");
  });

  test("the state shown after an accepted answer is the one the api returns, not the one asked for", async ({ page, scenario }) => {
    await scenario("env_paper");
    await setAuto(AUTO.off());
    await page.goto("/switch");
    // The console's route says "accepted" and the api's state does not change.
    await page.route("**/api/control/standing_grant", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ record: { type: "standing_grant" }, audit: { seq: 9, hash: "00" } }) }));
    await page.getByTestId("give-open").click();
    await fillLimits(page);
    await page.getByRole("dialog").getByLabel(/One-time step-up code/).fill(RIGHT);
    await page.getByRole("dialog").getByRole("button", { name: "Give the standing yes", exact: true }).click();
    await expect(result(page)).toContainText("Accepted and audited");
    await expect(result(page)).toContainText("The state on this page is read again now");
    await expect(stateCard(page)).toContainText("Automatic arming is off.");
    await expect(stateCard(page)).not.toContainText("Automatic arming is on.");
  });

  test("it is not offered on an account that is not PAPER, and nothing is sent", async ({ page }) => {
    await setAuto(AUTO.off());
    await page.goto("/switch");
    await page.getByTestId("give-open").click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Account").selectOption("live-main");
    await expect(dlg.getByTestId("give-env-blocked")).toContainText("is not offered");
    await expect(dlg.getByRole("button", { name: "Review", exact: true })).toBeDisabled();
    await dlg.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await posts("standing_grant")).toHaveLength(0);
  });

  test("a figure the api would refuse is said before the code is asked for", async ({ page, scenario }) => {
    await scenario("env_paper");
    await page.goto("/switch");
    await page.getByTestId("give-open").click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Account").selectOption("paper-main");
    await dlg.getByLabel("Budget, options clone (US$)").fill("70");
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("0");
    await dlg.getByRole("button", { name: "Review", exact: true }).click();
    await expect(dlg.getByTestId("give-problems")).toContainText("per day limit must be at least US$1.00");
    await expect(dlg.getByLabel(/One-time step-up code/)).toHaveCount(0);
    expect(await posts("standing_grant")).toHaveLength(0);
  });
});

test.describe("nothing is sent twice, too early, or with what was typed before", () => {
  const dialog = (page: Page) => page.getByRole("dialog");
  /** Two presses in one go, before the page can draw again. */
  const pressTwice = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });

  test("two presses send one withdrawal, and one standing yes", async ({ page, scenario }) => {
    await scenario("env_paper");
    await setAuto(AUTO.off());
    await page.goto("/switch");
    await page.route("**/api/control/**", async (r) => { await new Promise((d) => setTimeout(d, 600)); await r.continue(); });
    await page.getByTestId("give-open").click();
    await fillLimits(page);
    await dialog(page).getByLabel(/One-time step-up code/).fill(RIGHT);
    await pressTwice(page, "Give the standing yes");
    await expect(result(page)).toContainText("Accepted and audited");
    await page.getByTestId("withdraw-open").click();
    await pressTwice(page, "Withdraw it");
    await expect(page.locator('[data-call="standing_revoke"]')).toContainText("Accepted and audited");
    await page.waitForTimeout(1500);
    expect(await posts("standing_grant")).toHaveLength(1);
    expect(await posts("standing_revoke")).toHaveLength(1);
  });

  test("two presses on Review only open the review: a yes is sent from the second step alone", async ({ page, scenario }) => {
    await scenario("env_paper");
    await page.goto("/switch");
    await page.getByTestId("give-open").click();
    await fillLimits(page);
    await expect(dialog(page).getByTestId("give-review")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Back", exact: true }).click();
    await pressTwice(page, "Review");
    await expect(dialog(page).getByTestId("give-review")).toBeVisible();
    await expect(dialog(page).getByLabel(/One-time step-up code/)).toHaveValue("");
    await page.waitForTimeout(800);
    expect(await posts("standing_grant")).toHaveLength(0);
  });

  test("the code does not stay for other limits after Back, nor the code and the account after Escape or Cancel", async ({ page, scenario }) => {
    await scenario("env_paper");
    await page.goto("/switch");
    const code = dialog(page).getByLabel(/One-time step-up code/);
    await page.getByTestId("give-open").click();
    await fillLimits(page);
    await code.fill(RIGHT);
    await dialog(page).getByRole("button", { name: "Back", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Review", exact: true }).click();
    await expect(code).toHaveValue("");
    for (const leave of [() => page.keyboard.press("Escape"), () => dialog(page).getByRole("button", { name: "Cancel", exact: true }).click()]) {
      await code.fill(RIGHT);
      await leave();
      await expect(dialog(page)).toBeHidden();
      await page.getByTestId("give-open").click();
      await expect(dialog(page).getByLabel("Account")).toHaveValue("");
      await fillLimits(page);
      await expect(code).toHaveValue("");
    }
    expect(await posts("standing_grant")).toHaveLength(0);
  });

  test("a figure finer than a cent is refused before the review, for it would be shown rounded", async ({ page, scenario }) => {
    await scenario("env_paper");
    await page.goto("/switch");
    await page.getByTestId("give-open").click();
    await fillLimits(page);
    await dialog(page).getByRole("button", { name: "Back", exact: true }).click();
    await dialog(page).getByLabel("Most it may lose on one trade (US$)").fill("4.999");
    await dialog(page).getByRole("button", { name: "Review", exact: true }).click();
    await expect(dialog(page).getByTestId("give-problems")).toContainText("at most two decimals");
    await expect(dialog(page).getByTestId("give-review")).toHaveCount(0);
  });
});

test.describe("the desk that is armed now, beside automatic arming, on this page and on Morning", () => {
  const CARDS = [["/switch", "switch-state"], ["/morning", "morning-tonight"]] as const;
  const ARMED = /The desk is armed now, until \w{3}, \w{3} \d{1,2}, \d{2}:\d{2} Sydney \(.+ New York\)\. It can still trade until then, whatever automatic arming says\. Stop, or Disarm on the Live page, ends it\./;
  const NOT_KNOWN = /It is not known whether the desk is armed now, and so whether it can still trade tonight/;
  /** What the api answers after a withdrawal: no yes, and nothing named as what ended it. */
  const withdrawn = () => autoAnswer({ outcome: "taken", night: { ny_date: "2026-12-01", attempted: true, refused: false, armed: true, taken: true, judged: true } }, sw("off"));

  test("is said whatever automatic arming says, a yes that was withdrawn included", async ({ page }) => {
    for (const [name, auto] of [["withdrawn", withdrawn], ["limits differ", () => ({ ...AUTO.on(), figures_match: false })], ...Object.entries(AUTO), ["no auto", null]] as [string, (() => Record<string, unknown>) | null][]) {
      await setAuto(auto === null ? null : auto());
      for (const [path, id] of CARDS) {
        await page.goto(path);
        await expect(page.getByTestId(id).getByTestId("armed-now"), `${name} ${path}`).toHaveText(ARMED);
      }
    }
  });

  test("is not said when the desk is not armed, and is not known when the read failed or is old", async ({ page, scenario }) => {
    await setAuto(withdrawn());
    for (const [name, words] of [["disarmed_holding", null], ["control_old", NOT_KNOWN], ["down", NOT_KNOWN]] as const) {
      await scenario(name);
      for (const [path, id] of CARDS) {
        await page.goto(path);
        await expect(page.getByTestId(id), `${name} ${path}`).toBeVisible();
        const line = page.getByTestId(id).getByTestId("armed-now");
        if (words === null) await expect(line, `${name} ${path}`).toHaveCount(0);
        else await expect(line, `${name} ${path}`).toHaveText(words);
        if (words !== null) await expect(page.locator("main")).not.toContainText("The desk is armed now, until");
      }
    }
  });

  test("the owner's own steps: he withdraws on an armed night, and both the answer and the page say that tonight can still trade", async ({ page }) => {
    await setAuto(AUTO.on());
    await page.goto("/switch");
    await page.getByTestId("withdraw-open").click();
    await page.getByRole("dialog").getByRole("button", { name: "Withdraw it" }).click();
    await expect(result(page)).toContainText("Accepted");
    await expect(result(page)).toContainText("It ends later nights only: if the desk is armed now, it can still trade tonight, until that arming ends. Stop, or Disarm on the Live page, ends tonight.");
    await setAuto(withdrawn());
    for (const [path, id] of CARDS) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toContainText("Off");
      await expect(page.getByTestId(id).getByTestId("armed-now")).toHaveText(ARMED);
      expect(await scan(page)).toEqual([]);
    }
  });
});

test("left open with no new answer, both pages say it as of when it was last read, in their sentences too", async ({ page }) => {
  await setAuto(AUTO.off());
  await page.clock.install();
  for (const [path, id, sentence, late] of [["/switch", "switch-state", "switch-sentence", /^When last read: [a-z]/], ["/morning", "morning-auto", "verdict-sentence", null]] as const) {
    await page.goto(path);
    await expect(page.getByTestId(id)).toContainText("Off");
    await expect(page.getByTestId(id).locator('[data-sourced="late"]')).toHaveCount(0);
    await expect(page.getByTestId(sentence)).not.toContainText("When last read");
    // The night reported, and so Morning's sentence, changes with the hour this runs at: the late one is that same sentence.
    const current = (await page.getByTestId(sentence).innerText()).trim();
    await expect(page.getByTestId("armed-now")).toHaveAttribute("data-armed", "armed");
    // No new draw comes.
    await page.route(/_rsc=/, () => undefined);
    await page.clock.runFor(35_000);
    await expect(page.getByTestId(id).locator('[data-sourced="late"]')).toContainText("late: this may no longer hold");
    await expect(page.getByTestId(sentence)).toHaveText(late ?? `When last read${/^(Also|In the last session): /.test(current) ? "," : ":"} ${current[0]!.toLowerCase()}${current.slice(1)} This may no longer hold.`);
    await expect(page.getByTestId("armed-now")).toHaveAttribute("data-armed", "not_known");
    if (path === "/switch") await expect(page.getByTestId("switch-late")).toContainText("Do not count on it being off.");
    await page.unroute(/_rsc=/);
  }
});

test.describe("on a phone, by touch and by keyboard", () => {
  test("the buttons are large enough to tap, and the dialog takes and gives back the focus", async ({ page }) => {
    await setAuto(AUTO.on());
    await page.goto("/switch");
    for (const id of ["withdraw-open", "give-open"]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box!.height, id).toBeGreaterThanOrEqual(44);
    }
    await page.getByTestId("withdraw-open").focus();
    await page.keyboard.press("Enter");
    const dlg = page.getByRole("dialog");
    await expect(dlg).toBeVisible();
    await expect(dlg).toHaveAccessibleName("Withdraw the standing yes");
    expect(await page.evaluate(() => document.activeElement?.closest("dialog") !== null)).toBe(true);
    for (const b of await dlg.getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await expect(page.getByTestId("withdraw-open")).toBeFocused();
    expect(await posts("standing_revoke")).toHaveLength(0);
  });

  for (const scheme of ["light", "dark"] as const) {
    test.describe(`${scheme} scheme`, () => {
      test.use({ colorScheme: scheme });
      test(`the page and both dialogs pass the accessibility scan in every state, in ${scheme}`, async ({ page, isMobile, scenario }) => {
        test.skip(!isMobile, "phone project only");
        for (const auto of [AUTO.on(), { ...AUTO.on(), figures_match: false }, AUTO.off(), autoAnswer({}, sw("off", { ended_by: { action: "disarm", reason: "LATCH", ts: at(3600) } })), { ...AUTO.on(), figures_checked_at: at(90_000) }, AUTO.suspended(), AUTO.not_known(), null]) {
          await setAuto(auto);
          await page.goto("/switch");
          await expect(page.locator("h1")).toBeVisible();
          await expect(stateCard(page)).toBeVisible();
          expect(await scan(page)).toEqual([]);
        }
        await page.getByTestId("withdraw-open").click();
        expect(await scan(page)).toEqual([]);
        await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
        await scenario("env_paper");
        await page.goto("/switch");
        await page.getByTestId("give-open").click();
        expect(await scan(page)).toEqual([]);
        await fillLimits(page);
        await expect(page.getByTestId("give-review")).toBeVisible();
        expect(await scan(page)).toEqual([]);
      });
    });
  }
});
