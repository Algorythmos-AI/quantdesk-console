import { expect, mockLog, test } from "./fixtures";

// quantdesk-api #28 refuses an arming with a dollar limit or a listed budget under US$1, or no position at all
// (ARM_ZERO_LIMIT). The arm form says so as the figure is typed and never goes on to the step-up code with it, so the
// owner does not learn of it only after typing a one-time code. An engine left empty is still not armed, and not sent.
test.describe("the arm form and the api's US$1 floor", () => {
  test("a zero limit is refused in the form, before the review and the step-up code; an empty engine is not sent", async ({ page }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: "Disarm" }).click();
    await page.getByRole("dialog").getByLabel("Account").selectOption("live-main");
    await page.getByRole("dialog").getByRole("button", { name: "Disarm" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Disarmed and audited");

    const dlg = page.getByRole("dialog");
    await page.getByRole("button", { name: "Arm…" }).click();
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
    await dlg.getByLabel("Armed for (hours, up to 24)").fill("4");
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
});
