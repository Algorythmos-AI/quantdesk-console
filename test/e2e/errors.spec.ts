import type { Page } from "@playwright/test";
import { emit, expect, mockLog, test } from "./fixtures";

// The two error screens, the small parts of a frame that fail alone, and the age of the lists the owner controls
// offer. The faults here cannot ship: each is put into this browser only, by the test, as test/e2e/ages.spec.ts does.

const flag = (page: Page, on: boolean) => page.evaluate((v) => void ((window as unknown as { __fault?: boolean }).__fault = v), on);

test.describe("the last-resort screen", () => {
  test("when the frame cannot be drawn, kill 1 is still set from it, confirmed and audited, with no machine key", async ({ page }) => {
    // The header's live link opens the stream when the frame mounts: here that throws, which takes the root layout down.
    await page.addInitScript(() => {
      (window as unknown as { EventSource: unknown }).EventSource = function () {
        throw new Error("e2e synthetic frame fault 9a2f");
      };
    });
    await page.goto("/today");
    await expect(page.getByTestId("global-error")).toContainText("The console could not be drawn");
    await expect(page.getByTestId("global-error")).toContainText("This is not an all-clear");
    await expect(page.getByText("sent nothing and changed nothing")).toHaveCount(0);
    // Nothing that opens risk is offered.
    await expect(page.getByRole("button", { name: /Arm|Clear|Disarm/ })).toHaveCount(0);
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    // The confirm step, as on the control bar: what it does, where it applies, a reason code.
    const confirm = page.getByTestId("global-kill-confirm");
    await expect(confirm).toContainText("Kill state 1: No entries");
    await expect(page.getByTestId("global-kill-result")).toBeEmpty();
    expect((await mockLog()).filter((r) => r.method === "POST")).toHaveLength(0);
    await confirm.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("global-kill-result")).toContainText("Done and audited");
    const calls = (await mockLog()).filter((r) => r.method === "POST");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe("/control/kill");
    expect(JSON.parse(calls[0]!.body)).toEqual({ scope: "root", state: 1, reason_code: "OWNER" });
    expect(Object.keys(calls[0]!.headers).filter((h) => h.startsWith("x-qd-"))).toEqual([]);
  });

  test("a kill the api refuses is said as refused, and one that cannot be confirmed as not confirmed", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { EventSource: unknown }).EventSource = function () {
        throw new Error("e2e synthetic frame fault 9a2f");
      };
    });
    await page.goto("/today");
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await page.getByLabel("Applies to").selectOption({ label: "options clone only" });
    await page.route("**/api/control/kill", (r) => r.abort());
    await page.getByRole("button", { name: "Set kill 3" }).click();
    // No answer of any kind: whether it left the browser is not known, and both are said.
    await expect(page.getByTestId("global-kill-result")).toContainText("Not sent or not confirmed");
    await page.unroute("**/api/control/kill");
    // The next kill opens on every engine, not on the engine the one before was left on.
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await expect(page.getByLabel("Applies to")).toHaveValue("root");
    await page.getByRole("button", { name: "Set kill 3" }).click();
    await expect(page.getByTestId("global-kill-result")).toContainText("Done and audited");
    let calls = (await mockLog()).filter((r) => r.method === "POST");
    expect(JSON.parse(calls.at(-1)!.body)).toEqual({ scope: "root", state: 3, reason_code: "OWNER" });
    // The engine kill that was not confirmed is still on screen beside it, and one engine can still be picked.
    await expect(page.getByTestId("global-kill-result")).toContainText("Not sent or not confirmed");
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await page.getByLabel("Applies to").selectOption({ label: "options clone only" });
    await page.getByRole("button", { name: "Set kill 3" }).click();
    await expect(page.getByTestId("global-kill-result")).not.toContainText("Not sent or not confirmed");
    calls = (await mockLog()).filter((r) => r.method === "POST");
    expect(JSON.parse(calls.at(-1)!.body)).toEqual({ scope: "engine", engine: "options_clone", state: 3, reason_code: "OWNER" });
  });
});

test.describe("the last-resort screen, tried again", () => {
  const broken = (page: Page) =>
    page.addInitScript(() => {
      (window as unknown as { EventSource: unknown }).EventSource = function () {
        throw new Error("e2e synthetic frame fault 9a2f");
      };
    });

  test("the answer to a kill stays when the console is tried again and still cannot be drawn", async ({ page }) => {
    await broken(page);
    await page.goto("/today");
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByTestId("global-kill-confirm").getByRole("button", { name: "Set kill 1" }).click();
    const result = page.getByTestId("global-kill-result");
    await expect(result).toContainText("Done and audited");
    const said = /Done and audited.*entry \d+\./s.exec(await result.innerText())![0].replace(/\s+/g, " ");
    for (let i = 0; i < 2; i += 1) {
      await page.getByTestId("global-error").evaluate((el) => ((el as unknown as { seen?: boolean }).seen = true));
      await page.getByRole("button", { name: "Try again" }).click();
      await expect.poll(() => page.getByTestId("global-error").evaluate((el) => (el as unknown as { seen?: boolean }).seen === true)).toBe(false);
      await expect(result).toHaveText(said, { useInnerText: true });
    }
  });

  test("while a kill is on its way the screen cannot be tried again, and its answer is shown when it comes", async ({ page }) => {
    await broken(page);
    await page.goto("/today");
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    // Only the root kill is held back; a kill on one engine is answered at once.
    await page.route("**/api/control/kill", async (r) => {
      if ((r.request().postDataJSON() as { scope?: string }).scope === "root") await held;
      await r.continue();
    });
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await page.getByTestId("global-kill-confirm").getByRole("button", { name: "Set kill 3" }).click();
    const again = page.getByRole("button", { name: "Try again" });
    await expect(again).toBeDisabled();
    const result = page.getByTestId("global-kill-result");
    await expect(result).toContainText("Sending: Kill 3, every engine");
    // Every kill stays offered while one is out. Another one is sent now and answered; the same one again is not.
    await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeEnabled();
    await page.getByRole("button", { name: /^Kill 3/ }).click();
    await expect(page.getByTestId("global-kill-confirm").getByRole("button", { name: "Set kill 3" })).toBeDisabled();
    await page.getByTestId("global-kill-confirm").getByLabel("Applies to").selectOption({ label: "options clone only" });
    await page.getByTestId("global-kill-confirm").getByRole("button", { name: "Set kill 3" }).click();
    await expect(result).toContainText("Done and audited");
    await expect(result).toContainText("Kill 3, options clone only");
    await expect(result).toContainText("Sending: Kill 3, every engine");
    await expect(again).toBeDisabled();
    release();
    await expect(result).not.toContainText("Sending");
    await expect(again).toBeEnabled();
    expect((await mockLog()).filter((r) => r.method === "POST")).toHaveLength(2);
  });

  test("a kill sent from it that gets no answer in time ends as outcome unknown, and the screen can be tried again", async ({ page }) => {
    await broken(page);
    await page.clock.install();
    await page.goto("/today");
    await page.route("**/api/control/kill", () => undefined); // never answered
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByTestId("global-kill-confirm").getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("global-kill-result")).toContainText("Sending");
    await page.clock.fastForward(21_000);
    await expect(page.getByTestId("global-kill-result")).toContainText("Outcome unknown");
    await expect(page.getByTestId("global-kill-result")).toContainText("check the audit log");
    await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
    // The owner has read the line and dismisses it.
    await page.getByTestId("global-kill-result").getByRole("button", { name: "Dismiss: Kill 1, every engine" }).click();
    await expect(page.getByTestId("global-kill-result")).not.toContainText("Outcome unknown");
  });

  test("two clicks on the confirm in one moment send one kill", async ({ page }) => {
    await broken(page);
    await page.goto("/today");
    await page.getByRole("button", { name: /^Kill 2/ }).click();
    await page.getByTestId("global-kill-confirm").getByRole("button", { name: "Set kill 2" }).evaluate((b) => {
      (b as HTMLButtonElement).click();
      (b as HTMLButtonElement).click();
    });
    await expect(page.getByTestId("global-kill-result")).toContainText("Done and audited");
    await page.waitForTimeout(500);
    expect((await mockLog()).filter((r) => r.method === "POST")).toHaveLength(1);
  });
});

test.describe("a page whose frame could not be drawn", () => {
  // The safety panel, which is in the frame of the page, is the only reader of a tile's source key: with the flag up,
  // working that key out throws, in this browser only.
  const fault = (page: Page) =>
    page.addInitScript(() => {
      const w = window as unknown as { __fault?: boolean };
      const replace = String.prototype.replace;
      String.prototype.replace = function (this: string, ...args: unknown[]) {
        if (w.__fault === true && args[0] instanceof RegExp && args[0].source === "^(latch|kill|protect)-") throw new Error("e2e synthetic page fault 3b7d");
        return (replace as (...a: unknown[]) => string).apply(this, args);
      } as typeof String.prototype.replace;
    });

  test("comes back by itself when it can be drawn again, with no click", async ({ page }) => {
    await fault(page);
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await flag(page, true);
    await expect(page.getByTestId("page-error")).toContainText("This page could not be drawn");
    await expect(page.getByTestId("page-error")).toContainText("this is not an all-clear");
    await expect(page.getByTestId("page-error-retry")).toContainText("tried again by itself");
    await expect(page.getByRole("button", { name: /^Kill 1/ })).toBeVisible();
    // Still broken: a new draw arrives, the page is tried and fails again, and the screen stays.
    await emit();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("page-error")).toBeVisible();
    await flag(page, false);
    await expect(page.getByTestId("page-error")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
  });

  test("a kill being typed on it is not taken away by a retry, and goes through", async ({ page }) => {
    await fault(page);
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await flag(page, true);
    await expect(page.getByTestId("page-error")).toBeVisible();
    await page.getByRole("button", { name: /^Kill 2/ }).click();
    await page.getByLabel("Reason code").fill("E2E_HELD");
    // The cause goes while the dialog is open, and draws keep arriving: the page is not tried until the dialog is done.
    await flag(page, false);
    await emit();
    await page.waitForTimeout(2500);
    await emit();
    await page.waitForTimeout(1500);
    await expect(page.getByLabel("Reason code")).toHaveValue("E2E_HELD");
    await expect(page.getByTestId("page-error")).toBeVisible();
    await page.getByRole("button", { name: "Set kill 2" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
    const calls = (await mockLog()).filter((r) => r.method === "POST");
    expect(JSON.parse(calls.at(-1)!.body)).toEqual({ scope: "root", state: 2, reason_code: "E2E_HELD" });
    // With the dialog closed the page comes back, shows the kill, and still says what the api answered.
    await expect(page.getByTestId("page-error")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "on");
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
  });

  test("the answer to a kill set on it stays through every retry, and is still there when the page is back", async ({ page }) => {
    test.setTimeout(90_000); // three retries and the way back, each on the page's ten-second rhythm
    await fault(page);
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await flag(page, true);
    await expect(page.getByTestId("page-error")).toBeVisible();
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    const result = page.getByTestId("control-result");
    await expect(result).toContainText("Done and audited");
    const said = /Done and audited.*entry \d+\./s.exec(await result.innerText())![0].replace(/\s+/g, " ");
    // The cause stays: each draw that lands tries the page again and draws this screen again. Three of them.
    const screen = page.getByTestId("page-error");
    for (let i = 0; i < 3; i += 1) {
      await screen.evaluate((el) => ((el as unknown as { seen?: boolean }).seen = true));
      await emit();
      await expect.poll(() => screen.evaluate((el) => (el as unknown as { seen?: boolean }).seen === true), { timeout: 15_000 }).toBe(false);
      await expect(result).toHaveText(said, { useInnerText: true });
    }
    await flag(page, false);
    await expect(page.getByTestId("page-error")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "on");
    await expect(result).toHaveText(said, { useInnerText: true });
  });

  test("a retry does not take the screen away while a kill is on its way to the api", async ({ page }) => {
    await fault(page);
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await flag(page, true);
    const screen = page.getByTestId("page-error");
    await expect(screen).toBeVisible();
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/api/control/kill", async (r) => {
      await held;
      await r.continue();
    });
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await screen.evaluate((el) => ((el as unknown as { seen?: boolean }).seen = true));
    await emit();
    await page.waitForTimeout(3000);
    await emit();
    await page.waitForTimeout(1500);
    expect(await screen.evaluate((el) => (el as unknown as { seen?: boolean }).seen === true), "the screen was not drawn again while the kill was on its way").toBe(true);
    release();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
  });

  test("two clicks on the confirm in one moment send one kill", async ({ page }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).evaluate((b) => {
      (b as HTMLButtonElement).click();
      (b as HTMLButtonElement).click();
    });
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
    await page.waitForTimeout(500);
    expect((await mockLog()).filter((r) => r.method === "POST")).toHaveLength(1);
  });
});

test.describe("a small part of a frame that cannot be drawn", () => {
  test("says so in its place: the page, its panes and the safety card stay", async ({ page }) => {
    // The freshness badge is the only thing that sets `data-fresh`: with the flag up, drawing one throws.
    await page.addInitScript(() => {
      const w = window as unknown as { __fault?: boolean };
      const set = Element.prototype.setAttribute;
      Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
        if (w.__fault === true && name === "data-fresh") throw new Error("e2e synthetic part fault 6e0c");
        return set.call(this, name, value);
      };
    });
    await page.goto("/today");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await flag(page, true);
    await page.getByRole("link", { name: /^Options/ }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Options Clone" })).toBeVisible();
    const part = page.getByTestId("part-error").first();
    await expect(part).toContainText("Freshness: unknown");
    await expect(page.getByTestId("page-error")).toHaveCount(0);
    await expect(page.getByTestId("safety-card")).toBeVisible();
    // The cause goes: the next draw draws the badge in its place.
    await flag(page, false);
    await expect(page.getByTestId("part-error")).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1 }).locator("..").getByTestId("fresh-badge")).toBeVisible();
  });
});

test.describe("the lists the owner controls offer", () => {
  const row = (page: Page) => page.getByTestId("delivery-row").first().getByRole("button", { name: /Close delivery/ });

  test("stay current while draws keep arriving with the same lists", async ({ page, scenario }) => {
    await page.clock.install();
    await scenario("delivered");
    await page.goto("/live");
    await expect(row(page)).toBeEnabled();
    for (let i = 0; i < 5; i += 1) {
      const before = (await mockLog()).filter((r) => r.path === "/deliveries").length;
      await page.clock.runFor(10_500);
      await expect.poll(async () => (await mockLog()).filter((r) => r.path === "/deliveries").length).toBeGreaterThan(before);
      await expect(page.getByTestId("live-link")).not.toHaveAttribute("data-refreshing", "");
    }
    await expect(page.getByTestId("lists-late")).toHaveCount(0);
    await expect(row(page)).toBeEnabled();
  });

  test("when draws stop they are said to be late with their age, a listed delivery cannot be closed from its row, and a kill still works", async ({ page, scenario }) => {
    await page.clock.install();
    await scenario("delivered");
    await page.goto("/live");
    await expect(row(page)).toBeEnabled();
    await page.route(/_rsc=/, () => undefined); // the redraw requests never answer
    await page.clock.runFor(29_000);
    await expect(page.getByTestId("lists-late")).toHaveCount(0);
    await page.clock.runFor(16_000);
    await expect(page.getByTestId("lists-late")).toContainText("These lists are late");
    await expect(page.getByTestId("lists-late")).toContainText(/4\d s ago/);
    await expect(row(page)).toBeDisabled();
    await expect(page.getByTestId("delivery-row").first()).toContainText("off: this list is late");
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
  });

  test("a close opened from a row is not sent once that delivery has left the list, and the dialog says so", async ({ page, scenario }) => {
    await scenario("delivered");
    await page.goto("/live");
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await row(page).click();
    const confirm = page.getByRole("button", { name: "Close it" });
    await expect(confirm).toBeEnabled();
    // The list is read again and the delivery is not in it any more (closed elsewhere, or gone). The list is not late.
    await scenario("default");
    // An order event: on a page with live rows a snapshot event is a read of the engines, and draws the page only if that read shows a change.
    await emit("order");
    await expect(page.getByTestId("deliveries")).toContainText("None recorded", { timeout: 15_000 });
    await expect(page.getByTestId("lists-late")).toHaveCount(0);
    await expect(page.getByTestId("gone-row")).toContainText("no longer in the list");
    await expect(confirm).toBeDisabled();
    // Not sent even when the form is submitted past the button.
    await page.getByRole("dialog").locator("form").evaluate((f) => (f as HTMLFormElement).requestSubmit());
    await page.waitForTimeout(500);
    expect((await mockLog()).filter((r) => r.method === "POST")).toHaveLength(0);
    // A kill is not held up by any of this.
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: /^Kill 1/ }).click();
    await page.getByRole("button", { name: "Set kill 1" }).click();
    await expect(page.getByTestId("control-result")).toContainText("Done and audited");
  });

  test("a close opened from a row is not sent once the list has gone late", async ({ page, scenario }) => {
    await page.clock.install();
    await scenario("delivered");
    await page.goto("/live");
    await row(page).click();
    await expect(page.getByRole("button", { name: "Close it" })).toBeEnabled();
    await page.route(/_rsc=/, () => undefined);
    await page.clock.runFor(45_000);
    await expect(page.getByTestId("late-row")).toContainText("is late");
    await expect(page.getByRole("button", { name: "Close it" })).toBeDisabled();
    expect((await mockLog()).filter((r) => r.method === "POST")).toHaveLength(0);
  });
});
