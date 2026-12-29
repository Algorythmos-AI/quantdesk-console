import { expect, mockLog, scan, test } from "./fixtures";

// Stop sits in the strip at the top of every page: the kills only, drawn before any read answers, and needing none.
test.describe("Stop, from the strip on every page", () => {
  test("is on every page, opens with no level picked, and sends nothing until one is", async ({ page }) => {
    for (const path of ["/", "/last-night", "/today", "/trades", "/calendar"]) {
      await page.goto(path);
      await expect(page.getByTestId("rail-stop")).toBeVisible();
    }
    await page.getByTestId("rail-stop").click();
    const dlg = page.getByTestId("rail-stop-dialog");
    await expect(dlg.getByRole("heading", { name: "Stop trading" })).toBeVisible();
    for (const n of [1, 2, 3]) await expect(dlg.getByRole("radio", { name: new RegExp(`^Kill ${n}`) })).not.toBeChecked();
    await expect(dlg.getByRole("combobox", { name: "Applies to" })).toHaveValue("root");
    await dlg.getByRole("button", { name: "Send the kill" }).click();
    // The form asks for a level: the dialog is still open and nothing went to the api.
    await expect(dlg.getByRole("heading", { name: "Stop trading" })).toBeVisible();
    expect((await mockLog()).filter((l) => l.method === "POST" && l.path.startsWith("/control/"))).toEqual([]);
    expect(await scan(page)).toEqual([]);
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(dlg.getByRole("heading", { name: "Stop trading" })).toHaveCount(0);
  });

  test("a kill sent from a page with no controls of its own is answered in the strip, and the strip then says it", async ({ page }) => {
    await page.goto("/trades");
    await page.getByTestId("rail-stop").click();
    const dlg = page.getByTestId("rail-stop-dialog");
    await dlg.getByRole("radio", { name: /^Kill 1/ }).check();
    await dlg.getByRole("button", { name: "Send kill 1" }).click();
    const result = page.getByTestId("rail-done");
    await expect(result).toContainText("Kill 1, every engine");
    await expect(result).toContainText("Done and audited");
    await expect(page.getByTestId("rail-open")).toBeHidden();
    const kills = (await mockLog()).filter((l) => l.method === "POST" && l.path === "/control/kill");
    expect(kills).toHaveLength(1);
    expect(JSON.parse(kills[0]!.body)).toMatchObject({ scope: "root", state: 1, reason_code: "OWNER" });
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "kill", { timeout: 15_000 });
  });

  test("on a page with its own controls, a kill sent from the strip is answered once, in the page's controls", async ({ page }) => {
    await page.goto("/today");
    await page.getByTestId("rail-stop").click();
    const dlg = page.getByTestId("rail-stop-dialog");
    await dlg.getByRole("radio", { name: /^Kill 2/ }).check();
    await dlg.getByRole("combobox", { name: "Applies to" }).selectOption("gap_hunter");
    await dlg.getByRole("button", { name: "Send kill 2" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Kill 2, gap hunter only");
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
    await expect(page.getByTestId("rail-done")).toHaveCount(0);
    await expect(page.getByTestId("rail-open")).toBeHidden();
  });

  test("works while every read fails: drawn at once, sent, and its answer said", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/trades");
    await expect(page.getByTestId("desk-banner")).toHaveAttribute("data-state", "unknown");
    await page.getByTestId("rail-stop").click();
    const dlg = page.getByTestId("rail-stop-dialog");
    await dlg.getByRole("radio", { name: /^Kill 3/ }).check();
    await dlg.getByRole("button", { name: "Send kill 3" }).click();
    const line = page.getByTestId("rail-done").locator('[data-call="kill:3:root"]');
    await expect(line).toContainText("Done and audited");
  });

  for (const where of ["/trades", "/today"]) {
    test(`a kill with no answer stays in view in the strip, scrolled to the foot of ${where}, and is never left blank`, async ({ page }) => {
      await page.route("**/api/control/kill", (r) => r.abort());
      await page.goto(where);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.getByTestId("rail-stop").click();
      const dlg = page.getByTestId("rail-stop-dialog");
      await dlg.getByRole("radio", { name: /^Kill 1/ }).check();
      await dlg.getByRole("button", { name: "Send kill 1" }).click();
      const line = page.getByTestId("rail-open").locator('[data-call="kill:1:root"]');
      await expect(line).toBeInViewport();
      await expect(line).not.toContainText("Sending", { timeout: 25_000 });
      await expect(line).not.toContainText("Done");
      await expect(line).toBeInViewport();
      if (where === "/trades") {
        await line.getByRole("button", { name: /^Dismiss/ }).click();
        await expect(page.getByTestId("rail-open")).toBeHidden();
      } else {
        // Today's own controls carry Dismiss and announce the line; the strip shows it, once, without a second button.
        await expect(line.getByRole("button")).toHaveCount(0);
        await expect(page.getByTestId("control-result").locator('[data-call="kill:1:root"]')).toContainText("Dismiss");
      }
    });
  }

  test("is drawn and sends while the reads never answer", async ({ page, scenario }) => {
    await scenario("hang");
    await page.goto("/trades", { waitUntil: "commit" });
    await expect(page.getByTestId("rail-stop")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("rail-stop").click();
    const dlg = page.getByTestId("rail-stop-dialog");
    await dlg.getByRole("radio", { name: /^Kill 1/ }).check();
    await dlg.getByRole("button", { name: "Send kill 1" }).click();
    await expect(page.locator('[data-call="kill:1:root"]').first()).toBeVisible();
    await expect.poll(async () => (await mockLog()).filter((l) => l.path === "/control/kill").length).toBe(1);
  });

  test("an engine that leaves the list while the dialog is open is not sent, as in the owner controls", async ({ page, scenario }) => {
    await page.goto("/live");
    await page.getByTestId("rail-stop").click();
    const dlg = page.getByTestId("rail-stop-dialog");
    await dlg.getByRole("radio", { name: /^Kill 3/ }).check();
    await dlg.getByLabel("Applies to").selectOption("gap_hunter");
    await scenario("first_live");
    await expect(page.getByTestId("rail-gone-scope")).toBeVisible({ timeout: 20_000 });
    await expect(dlg.getByLabel("Applies to")).toHaveValue("gap_hunter");
    await expect(dlg.getByRole("button", { name: "Send kill 3" })).toBeDisabled();
    expect((await mockLog()).filter((l) => l.path === "/control/kill")).toHaveLength(0);
    await dlg.getByLabel("Applies to").selectOption("root");
    await expect(page.getByTestId("rail-gone-scope")).toHaveCount(0);
    await dlg.getByRole("button", { name: "Send kill 3" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Kill 3, every engine");
    const kills = (await mockLog()).filter((l) => l.path === "/control/kill");
    expect(kills).toHaveLength(1);
    expect(JSON.parse(kills[0]!.body)).toEqual({ scope: "root", state: 3, reason_code: "OWNER" });
  });
  test("on a page that reads no engine list, only a kill on every engine is offered", async ({ page }) => {
    await page.goto("/trades");
    await page.getByTestId("rail-stop").click();
    const dlg = page.getByTestId("rail-stop-dialog");
    await expect(dlg.getByLabel("Applies to").locator("option")).toHaveCount(1);
    await expect(dlg.getByLabel("Applies to")).toHaveValue("root");
    await expect(dlg.getByTestId("rail-root-only")).toBeVisible();
  });
  test("a list carried over from an earlier page offers engines only while it is current", async ({ page }) => {
    test.slow();
    await page.goto("/live");
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Scorecard", exact: true }).click();
    await expect(page).toHaveURL(/\/trades$/);
    await page.getByTestId("rail-stop").click();
    const dlg = page.getByTestId("rail-stop-dialog");
    await expect(dlg.getByLabel("Applies to").locator("option")).not.toHaveCount(1);
    await dlg.getByRole("button", { name: "Cancel" }).click();
    // /trades reads no list: past the limit the one from Live is no longer offered.
    await page.waitForTimeout(32_000);
    await page.getByTestId("rail-stop").click();
    await expect(dlg.getByLabel("Applies to").locator("option")).toHaveCount(1);
    await expect(dlg.getByTestId("rail-root-only")).toBeVisible();
  });
});
