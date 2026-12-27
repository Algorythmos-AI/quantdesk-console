import { expect, mockLog, newYorkMorning, test } from "./fixtures";

// D-032: the desk may trade the owner's own paper account. Every page says which environment the account's latest
// snapshot names, with an icon and a word (rule 7); unknown is never drawn as live, and the arm dialog offers no send
// without a known, current environment. The request carries what the dialog showed; the api's ENV_MISMATCH is shown
// like every refusal.
test.describe("the environment on every page and in the arm dialog", () => {
  for (const path of ["/", "/today", "/live", "/host", "/operations"]) {
    test(`PAPER with its icon on ${path}`, async ({ page, scenario }) => {
      await scenario("env_paper");
      await page.goto(path);
      const env = page.getByTestId("desk-env");
      await expect(env).toContainText("PAPER");
      await expect(env.locator("svg")).toHaveCount(1);
      await expect(env).toHaveAttribute("data-env", "paper");
    });
  }

  test("an old snapshot@1 with no env is Environment unknown, never LIVE", async ({ page, scenario }) => {
    await scenario("env_v1");
    await page.goto("/today");
    const env = page.getByTestId("desk-env");
    await expect(env).toContainText("Environment unknown");
    await expect(env).not.toContainText("LIVE");
    await expect(env).toHaveAttribute("data-env", "unknown");
  });

  test("a late snapshot shows its word and the late marker", async ({ page, scenario }) => {
    await scenario("env_paper_late");
    await page.goto("/today");
    await expect(page.getByTestId("desk-env")).toContainText("PAPER, late");
  });

  test("arming is not offered once the lists are late, though the snapshot is current, and the dialog says PAPER, late", async ({ page, scenario }) => {
    await page.clock.install();
    await scenario("env_paper");
    await page.goto("/live");
    await expect(page.getByTestId("desk-env")).toContainText("PAPER");
    await page.route(/_rsc=/, () => undefined); // the redraws never answer
    await page.clock.runFor(45_000);
    await expect(page.getByTestId("lists-late")).toContainText("These lists are late");
    await expect(page.getByTestId("desk-env")).toContainText("PAPER, late");
    const dlg = page.getByRole("dialog");
    await page.getByRole("button", { name: "Arm…", exact: true }).click();
    await dlg.getByLabel("Account").selectOption("paper-main");
    await expect(dlg.getByTestId("arm-env-unknown")).toContainText("PAPER, late");
    await expect(dlg.getByTestId("arm-env-unknown")).toContainText("arming is not offered");
    await expect(dlg.getByTestId("arm-env")).toHaveCount(0);
  });

  test("the arm review on paper names PAPER and the request carries env paper", async ({ page, scenario }) => {
    await scenario("env_paper");
    await newYorkMorning(page);
    await page.goto("/live");
    const dlg = page.getByRole("dialog");
    await page.getByRole("button", { name: "Arm…", exact: true }).click();
    await dlg.getByLabel("Account").selectOption("paper-main");
    await dlg.getByLabel("Budget, options clone (US$)").fill("70");
    await dlg.getByLabel("Most it may lose on one trade (US$)").fill("5");
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("15");
    await dlg.getByLabel("Most it may lose in a week (US$)").fill("30");
    await dlg.getByLabel("Most positions at once").fill("1");
    await dlg.getByLabel("Most gross exposure (US$)").fill("100");
    await dlg.getByLabel("Armed for (hours)").fill("4");
    await dlg.getByRole("button", { name: "Review" }).click();
    const review = page.getByTestId("arm-review");
    await expect(review).toContainText("You are arming PAPER trading on paper-main");
    await expect(review).toContainText("Treat every figure as real money.");
    await dlg.getByLabel(/step-up code/).fill("246810");
    await dlg.getByRole("button", { name: "Arm with these limits" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Armed and audited");
    const posts = (await mockLog()).filter((l) => l.path === "/control/arm");
    expect(JSON.parse(posts.at(-1)!.body).env).toBe("paper");
  });

  test("with the environment unknown the dialog says why and offers no send", async ({ page, scenario }) => {
    await scenario("env_v1");
    await page.goto("/live");
    const dlg = page.getByRole("dialog");
    await page.getByRole("button", { name: "Arm…", exact: true }).click();
    await dlg.getByLabel("Account").selectOption("live-main");
    await expect(dlg.getByTestId("arm-env-unknown")).toContainText("Environment unknown");
    await expect(dlg.getByRole("button", { name: "Review" })).toBeDisabled();
  });

  test("the api's ENV_MISMATCH is shown as a refusal with its audit line", async ({ page, scenario }) => {
    await scenario("env_mismatch");
    await newYorkMorning(page);
    await page.goto("/live");
    const dlg = page.getByRole("dialog");
    await page.getByRole("button", { name: "Arm…", exact: true }).click();
    await dlg.getByLabel("Account").selectOption("paper-main");
    await dlg.getByLabel("Budget, options clone (US$)").fill("70");
    await dlg.getByLabel("Most it may lose on one trade (US$)").fill("5");
    await dlg.getByLabel("Most it may lose in a day (US$)").fill("15");
    await dlg.getByLabel("Most it may lose in a week (US$)").fill("30");
    await dlg.getByLabel("Most positions at once").fill("1");
    await dlg.getByLabel("Most gross exposure (US$)").fill("100");
    await dlg.getByLabel("Armed for (hours)").fill("4");
    await dlg.getByRole("button", { name: "Review" }).click();
    // A valid code: the api checks the step-up before anything else, so ENV_MISMATCH is the answer to a proven owner.
    await dlg.getByLabel(/step-up code/).fill("246810");
    await dlg.getByRole("button", { name: "Arm with these limits" }).click();
    const result = page.getByTestId("control-result");
    await expect(result).toContainText("ENV_MISMATCH");
    await expect(result).toContainText(/audit/i);
  });
});
