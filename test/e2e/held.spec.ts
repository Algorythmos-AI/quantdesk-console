import { expect, test } from "./fixtures";

// Execution's own hold on the clone (no kill file; the parked clone has never sent a heartbeat). Every page says
// "Entries held" and why, and none says "In dispute", "Kill switch on" or "All clear". Tone follows the arming and the
// market's hours by the real clock here, so these checks read words; test/unit/held.test.ts fixes the time for tone.

test("Today says the clone's entries are held and why, never a dispute, a kill or an all-clear", async ({ page, scenario }) => {
  await scenario("held");
  await page.goto("/today");
  const panel = page.getByTestId("safety-panel");
  await expect(panel).toHaveAttribute("data-overall", /^held/);
  await expect(panel).toContainText(/Entries held|Held, not trading/);
  await expect(page.getByTestId("tile-kill-options_clone")).toContainText("Entries held");
  await expect(page.getByTestId("tile-kill-options_clone")).toContainText("No heartbeat from Options Clone since execution started");
  await expect(page.getByTestId("tile-kill-options_clone")).toHaveAttribute("data-on", "false");
  await expect(page.getByTestId("today-options")).toContainText("Entries held");
  await expect(page.getByTestId("today-options")).not.toContainText("Kill switch on");
  await expect(panel).not.toContainText("In dispute");
});

test("Options says Entries held and names the missing heartbeat", async ({ page, scenario }) => {
  await scenario("held");
  await page.goto("/options");
  await expect(page.getByTestId("now-state")).toContainText("Entries held");
  await expect(page.getByTestId("now-state")).not.toContainText("until the owner clears it");
  await expect(page.getByTestId("fact-kill")).toContainText("Entries held");
  await expect(page.getByTestId("fact-heartbeat")).toContainText("None since execution started");
});

test("the clear dialog says that clearing changes nothing for an engine whose entries are held", async ({ page, scenario }) => {
  await scenario("held");
  await page.goto("/live");
  await page.getByRole("button", { name: "Clear kill…" }).click();
  await expect(page.getByTestId("clear-held-note")).toContainText("clearing changes nothing");
});
