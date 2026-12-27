import { expect, test } from "./fixtures";

// A desk that has never been armed, with execution's own hold on the parked clone: no arming record, so no budget, no
// position, no order, and every service level empty. Nothing here is a fault and nothing is an all-clear: each page
// says which it is, once, and no zero reads as a cap the owner set.

test("Today says no account is armed, says the hold in full once, and no budget is in force", async ({ page, scenario }) => {
  await scenario("disarmed_held");
  await page.goto("/today");
  const panel = page.getByTestId("safety-panel");
  await expect(panel).toHaveAttribute("data-overall", /^held/);
  await expect(panel).toContainText("Held, not trading");
  await expect(panel).toContainText("no account is armed");
  await expect(panel).not.toContainText("or the market is closed");
  await expect(panel).not.toContainText("All clear");
  await expect(page.getByTestId("tile-kill-options_clone")).toContainText("the hold lifts when the heartbeats resume");
  const clone = page.getByTestId("today-options");
  await expect(clone).toContainText("No heartbeat from Options Clone since execution started");
  await expect(clone).toContainText("the kill tile says why in full");
  await expect(clone).not.toContainText("the hold lifts when the heartbeats resume");
  await expect(clone.getByTestId("today-figures")).toContainText("No budget in force: execution reports this engine not armed");
  await expect(clone.getByTestId("today-figures")).not.toContainText("of a US$0.00 budget");
});

test("Options does not show a green None for entries off while entries are held", async ({ page, scenario }) => {
  await scenario("disarmed_held");
  await page.goto("/options");
  await expect(page.getByTestId("fact-kill")).toContainText("Entries held");
  await expect(page.getByTestId("fact-entries-off")).toContainText("No code: see Kill switch");
  await expect(page.getByTestId("fact-heartbeat")).toContainText("None since execution started");
});

test("Live says no budget is in force and that no service level is in the snapshot", async ({ page, scenario }) => {
  await scenario("disarmed_held");
  await page.goto("/live");
  const engine = page.getByTestId("engine-options_clone");
  await expect(engine).toContainText("No budget in force: execution reports this engine not armed.");
  await expect(engine.getByTestId("slo-none")).toContainText("No service level is in this snapshot");
  await expect(engine.getByText("Not reported")).toHaveCount(4);
});

test("Risk says no dollar limit is in force, as an answer and not as a missing feed", async ({ page, scenario }) => {
  await scenario("disarmed_held");
  await page.goto("/risk");
  const arming = page.getByTestId("risk-arming");
  await expect(arming).toContainText("Not armed");
  await expect(arming.getByTestId("no-limits")).toContainText("No dollar limit is in force.");
  await expect(arming).not.toContainText("not reported yet");
  await expect(page.getByTestId("risk-options_clone")).toContainText("No budget in force: execution reports this engine not armed");
  await expect(page.getByTestId("risk-options_clone")).not.toContainText("of US$0.00");
});

// The arming window ended with a trade still open: execution's row has no budget, but the money is still committed.
test("Risk keeps the dollars still used when the arming ends with a trade open", async ({ page, scenario }) => {
  await scenario("disarmed_holding");
  await page.goto("/risk");
  await expect(page.getByTestId("risk-gap_hunter")).toContainText("Used US$10.50. No budget in force: execution reports this engine not armed");
  await expect(page.getByTestId("no-limits")).toContainText("no arming record is in force");
});

test("Risk does not say flatly that no limit is in force while a row still says armed, or on a late control state, or with no row read", async ({ page, scenario }) => {
  for (const [name, why] of [["disarm_not_taken_up", "snapshot still says it is armed"], ["disarmed_control_old", "that answer is not current"], ["snapshots_down", "not every engine's snapshot could be read"], ["first_live", "not every engine has sent a snapshot yet"]] as const) {
    await scenario(name);
    await page.goto("/risk");
    const note = page.getByTestId("no-limits");
    await expect(note).toContainText("is not known");
    await expect(note).toContainText(why);
    await expect(note).not.toContainText("no entry can be sent");
  }
});

test("Trades never says none has closed over rows it could not list", async ({ page, scenario }) => {
  await scenario("trades_unlisted");
  await page.goto("/trades");
  await expect(page.getByTestId("trade-counts")).toContainText("1 closed but not priced");
  await expect(page.getByText("can be listed: the counts above say why", { exact: false })).toBeVisible();
  await expect(page.getByText("No trade has closed", { exact: false })).toHaveCount(0);
});

test("Trades says the same over rows it had to skip", async ({ page, scenario }) => {
  await scenario("trades_skipped");
  await page.goto("/trades");
  await expect(page.getByText("can be listed: the counts above say why", { exact: false })).toBeVisible();
  await expect(page.getByText("No trade has closed", { exact: false })).toHaveCount(0);
});
