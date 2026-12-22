import { expect, test } from "./fixtures";

// An arming that funds one engine. Execution's row for an engine is "armed and this engine has a budget", so the other
// engine's row says not armed for as long as the arming lasts. That is what the arming asks for, not a disagreement
// between the control state and execution: the arming tile says Armed and names the engine with no budget.
// test/unit/safety.test.ts holds every case that must stay a dispute.

test("an engine the arming gives no budget is not a dispute: the tile says Armed and which engine has no budget", async ({ page, scenario }) => {
  await scenario("one_engine_funded");
  await page.goto("/");
  const arming = page.getByTestId("tile-arm-live-main");
  await expect(arming).toContainText("Armed");
  await expect(arming).toHaveAttribute("data-on", "true");
  await expect(arming).toContainText("No budget for Gap Hunter in this arming");
  await expect(page.getByTestId("safety-panel")).not.toContainText("In dispute");
  await expect(page.getByTestId("safety-panel")).not.toHaveAttribute("data-overall", "unknown");
});
