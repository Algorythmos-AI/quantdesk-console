import { expect, mockLog, newYorkClock, newYorkMorning, test } from "./fixtures";

// quantdesk-api #28 refuses an arming with a dollar limit or a listed budget under US$1, or no position at all
// (ARM_ZERO_LIMIT). The arm form says so as the figure is typed and never goes on to the step-up code with it, so the
// owner does not learn of it only after typing a one-time code. An engine left empty is still not armed, and not sent.
test.describe("the arm form and the api's US$1 floor", () => {
  test("a zero limit is refused in the form, before the review and the step-up code; an empty engine is not sent", async ({ page }) => {
    await newYorkMorning(page);
    await page.goto("/live");
    await page.getByRole("button", { name: "Disarm" }).click();
    await page.getByRole("dialog").getByLabel("Account").selectOption("live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Disarm" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Disarmed and audited");

    const dlg = page.getByRole("dialog");
    await page.getByRole("button", { name: "Arm…", exact: true }).click();
    // No default figure anywhere (AGENTS rule 8), the floor included.
    for (const input of await dlg.locator("input[inputmode]").all()) await expect(input).toHaveValue("");
    await dlg.getByLabel("Account").selectOption("live-main");
    // The gap hunter is left empty: not armed, so not refused.
    await dlg.getByLabel("Budget, options clone (US$)").fill("70");
    await dlg.getByLabel("Most it may lose on one trade (US$)").fill("5");
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("0");
    const hint = dlg.getByTestId("arm-problems");
    // Said as soon as it is typed, before the length is given.
    await expect(hint).toContainText("The per day limit must be at least US$1.00");
    await expect(hint).toContainText("ARM_ZERO_LIMIT");
    await dlg.getByLabel("Most it may lose in a week (US$)").fill("30");
    await dlg.getByLabel("Most positions at once").fill("0");
    await dlg.getByLabel("Most gross exposure (US$)").fill("0.5");
    await dlg.getByLabel("Armed for (hours)").fill("4");
    await expect(hint).toContainText("The most positions must be at least 1");
    await expect(hint).toContainText("The gross limit must be at least US$1.00");
    await dlg.getByRole("button", { name: "Review" }).click();
    await expect(page.getByTestId("arm-review")).toHaveCount(0);
    await expect(dlg.getByLabel(/step-up code/)).toHaveCount(0);

    // Corrected, it goes on to the review, and the empty engine is not in what would be sent.
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("15");
    await dlg.getByLabel("Most positions at once").fill("1");
    await dlg.getByLabel("Most gross exposure (US$)").fill("1");
    await expect(hint).toHaveCount(0);
    await dlg.getByRole("button", { name: "Review" }).click();
    await expect(page.getByTestId("arm-review")).toBeVisible();
    await dlg.getByLabel(/step-up code/).fill("000000");
    await dlg.getByRole("button", { name: "Arm with these limits" }).click();
    await expect(page.getByTestId("control-result")).toContainText("STEP_UP_INVALID");
    const posts = (await mockLog()).filter((l) => l.path === "/control/arm");
    expect(posts.length).toBeGreaterThan(0);
    expect(JSON.parse(posts.at(-1)!.body).budgets).toEqual([{ engine: "options_clone", usd: 70 }]);
  });
  // The api refuses an arming that ends after 16:30 New York on the day it is made (ARM_AFTER_1630_ET), or on another
  // New York day. The form says the longest arming that can be made now and never goes on to the code with a longer one.
  const fill = async (dlg: import("@playwright/test").Locator, hours: string) => {
    await dlg.getByLabel("Account").selectOption("live-main");
    await dlg.getByLabel("Budget, options clone (US$)").fill("70");
    await dlg.getByLabel("Most it may lose on one trade (US$)").fill("5");
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("15");
    await dlg.getByLabel("Most it may lose in a week (US$)").fill("30");
    await dlg.getByLabel("Most positions at once").fill("1");
    await dlg.getByLabel("Most gross exposure (US$)").fill("70");
    await dlg.getByLabel("Armed for (hours)").fill(hours);
  };
  const disarmAndOpen = async (page: import("@playwright/test").Page) => {
    await page.goto("/live");
    await page.getByRole("button", { name: "Disarm" }).click();
    await page.getByRole("dialog").getByLabel("Account").selectOption("live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Disarm" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Disarmed and audited");
    await page.getByRole("button", { name: "Arm…", exact: true }).click();
    return page.getByRole("dialog");
  };

  test("an arming that would end after 16:30 New York is refused in the form, with the longest that can be made", async ({ page }) => {
    await newYorkClock(page, 14, 0);
    const dlg = await disarmAndOpen(page);
    await expect(dlg.getByTestId("arm-length-hint")).toContainText("2.46 hours or fewer now");
    await fill(dlg, "4");
    await expect(dlg.getByTestId("arm-problems")).toContainText("That ends after 16:30 New York");
    await expect(dlg.getByTestId("arm-problems")).toContainText("give 2.46 hours or fewer");
    await dlg.getByRole("button", { name: "Review" }).click();
    await expect(page.getByTestId("arm-review")).toHaveCount(0);
    await expect(dlg.getByLabel(/step-up code/)).toHaveCount(0);
    await dlg.getByLabel("Armed for (hours)").fill("2.46");
    await expect(dlg.getByTestId("arm-problems")).toHaveCount(0);
    await dlg.getByRole("button", { name: "Review" }).click();
    await expect(page.getByTestId("arm-review")).toContainText("Ends about");
    await expect(page.getByTestId("arm-review")).toContainText("16:27 New York");
    expect((await mockLog()).filter((l) => l.path === "/control/arm")).toHaveLength(0);
  });

  test("an arming reviewed in time and sent too late goes back to the form with the reason, and nothing is sent", async ({ page }) => {
    await newYorkClock(page, 14, 0);
    const dlg = await disarmAndOpen(page);
    await fill(dlg, "2.46");
    await dlg.getByRole("button", { name: "Review" }).click();
    await expect(page.getByTestId("arm-review")).toBeVisible();
    // Ten minutes pass on the review before the code is typed: 14:10 and 2.46 hours ends after 16:30.
    await newYorkClock(page, 14, 10);
    await dlg.getByLabel(/step-up code/).fill("246810");
    await dlg.getByRole("button", { name: "Arm with these limits" }).click();
    await expect(page.getByTestId("arm-review")).toHaveCount(0);
    await expect(dlg.getByTestId("arm-problems")).toContainText("That ends after 16:30 New York");
    await expect(dlg.getByTestId("arm-problems")).toContainText("give 2.3 hours or fewer");
    await expect(page.getByTestId("control-result")).not.toContainText("Armed and audited");
    expect((await mockLog()).filter((l) => l.path === "/control/arm")).toHaveLength(0);
  });

  test("past 16:30 New York the form says no arming can be made, and offers no review", async ({ page }) => {
    await newYorkClock(page, 17, 0);
    const dlg = await disarmAndOpen(page);
    await expect(dlg.getByTestId("arm-length-hint")).toContainText("It is past 16:30 New York");
    await fill(dlg, "1");
    await expect(dlg.getByTestId("arm-problems")).toContainText("ARM_AFTER_1630_ET");
    await dlg.getByRole("button", { name: "Review" }).click();
    await expect(page.getByTestId("arm-review")).toHaveCount(0);
    await expect(dlg.getByLabel(/step-up code/)).toHaveCount(0);
  });
});
