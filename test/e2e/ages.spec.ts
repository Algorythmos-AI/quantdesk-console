import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { emit, expect, test } from "./fixtures";
import { PROVOKED } from "./server-errors";

// Ages that count in the browser, sources that turn late there, figures that rest on an old mark, panels that fail
// alone, and the script policy. The mock api answers every read with the same age, so a number that grows, or a badge
// that changes, between two redraws can only have come from the browser's own count.

/** A mark on the window: it is gone after a reload, and still there after a redraw. */
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { __kept: boolean }).__kept = true));
const kept = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true);

test.describe("ages count in the browser", () => {
  test("a snapshot's age grows without a reload", async ({ page }) => {
    await page.goto("/");
    const badge = page.getByTestId("today-options").getByTestId("fresh-badge");
    await expect(badge).toContainText(/Fresh · [34] s ago/);
    await mark(page);
    // The api says 3 s on every read: 6 and more is the browser counting.
    await expect(badge).toContainText(/Fresh · [6-9] s ago/, { timeout: 9000 });
    await expect(page.getByTestId("safety-panel")).toContainText(/Options Clone snapshot [6-9] s ago/);
    // The next redraw brings the api's figure again and the count starts over from it: it does not drift upward.
    await expect(badge).toContainText(/Fresh · [34] s ago/, { timeout: 9000 });
    expect(await kept(page)).toBe(true);
  });

  test("a fresh badge turns late when its limit passes, and the safety panel stops saying all clear", async ({ page, scenario }) => {
    await scenario("aging");
    await page.goto("/");
    const badge = page.getByTestId("today-options").getByTestId("fresh-badge");
    await expect(badge).toHaveAttribute("data-fresh", "fresh");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "clear");
    await mark(page);
    await expect(badge).toHaveAttribute("data-fresh", "late", { timeout: 9000 });
    await expect(badge).toContainText(/Late · 3\d s ago/);
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
    await expect(page.getByTestId("tile-latch-options_clone")).toContainText("Clear, but late");
    expect(await kept(page)).toBe(true);
  });

  test("a heartbeat and a service's last report count too", async ({ page, scenario }) => {
    await page.goto("/operations");
    const age = page.getByTestId("live-age").first();
    const first = await age.textContent();
    await expect(age).not.toHaveText(first ?? "", { timeout: 9000 });
    await scenario("aging");
    await page.goto("/options");
    // The snapshot passes its limit in the browser, and the heartbeat it carries is no longer vouched for.
    await expect(page.getByTestId("fact-heartbeat")).toContainText("snapshot late", { timeout: 9000 });
  });
});

test.describe("the server's draw and the browser's first draw agree", () => {
  for (const [path, name] of [["/", "default"], ["/options", "options_trade"], ["/options", "old_mark"], ["/live", "aging"], ["/operations", "default"]] as const) {
    test(`${path} (${name}) takes over with no error in the browser`, async ({ page, scenario }) => {
      const errors: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text());
      });
      if (name !== "default") await scenario(name);
      await page.goto(path);
      await expect(page.getByTestId("live-link")).toContainText("Live updates on");
      // Long enough for the ages to have counted at least once.
      await page.waitForTimeout(2500);
      expect(errors).toEqual([]);
    });
  }
});

test.describe("the control state's own age", () => {
  test("an old control document is late, never current", async ({ page, scenario }) => {
    await scenario("control_old");
    await page.goto("/");
    await expect(page.getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
    await expect(page.getByTestId("tile-kill-root")).toContainText("Off, but late");
    await expect(page.getByTestId("tile-arm-live-main")).toContainText("Armed, but late");
    await expect(page.getByTestId("safety-panel")).toContainText(/Control state 2 min ago \(late\)/);
  });
  test("a control document of this moment is current", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("tile-kill-root")).toHaveText(/Off$/);
    await expect(page.getByTestId("safety-panel")).toContainText(/Control state (just now|\d s ago)/);
  });
});

test.describe("open P&L and R on an old mark", () => {
  test("are drawn as current while the mark is", async ({ page, scenario }) => {
    await scenario("options_trade");
    await page.goto("/options");
    const row = page.getByTestId("option-position-row").first();
    await expect(row.getByTestId("open-pnl").locator("[data-mark]")).toHaveAttribute("data-mark", "current");
    await expect(row.getByTestId("r-now").locator("[data-mark]")).toHaveAttribute("data-mark", "current");
    await expect(row).not.toContainText("old mark");
  });
  test("are dimmed and labelled when the mark is older than the limit", async ({ page, scenario }) => {
    await scenario("old_mark");
    await page.goto("/options");
    const row = page.getByTestId("option-position-row").first();
    for (const cell of ["mark", "open-pnl", "r-now"]) {
      await expect(row.getByTestId(cell).locator("[data-mark]")).toHaveAttribute("data-mark", "old");
      await expect(row.getByTestId(cell)).toContainText("old mark");
    }
    await expect(row.getByTestId("open-pnl")).toContainText("+US$30.00");
    await expect(row.getByTestId("mark")).toContainText("5 min ago");
  });
});

test.describe("today's readiness figure names its source", () => {
  test("the committed copy is said to be the committed copy", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("today-readiness-source")).toContainText("committed copy");
    await expect(page.getByTestId("today-readiness-source")).toContainText("The api does not serve a checklist yet.");
  });
  test("the api's copy is said to be the api's", async ({ page, scenario }) => {
    await scenario("readiness_api");
    await page.goto("/");
    await expect(page.getByTestId("today-readiness-source")).toContainText("From the api, as of 2026-12-06");
  });
});

test.describe("one panel's failure stays in that panel", () => {
  test("the page keeps the safety panel and the owner controls", async ({ page, scenario }) => {
    await scenario("bad_budget");
    await page.goto("/live");
    const pane = page.getByTestId("pane-error");
    await expect(pane).toHaveCount(1);
    await expect(pane).toContainText("Arming and dollar limits: unknown");
    await expect(page.getByTestId("safety-panel")).toBeVisible();
    await expect(page.getByRole("button", { name: /Kill 1/ })).toBeVisible();
    await expect(page.getByTestId("engine-options_clone")).toBeVisible();
    await expect(page.getByTestId("capital-note")).toBeVisible();
    // The boundary hides the throw from the page, never from the server's log (global-teardown.ts lets this one through by name).
    await expect.poll(() => readFileSync(process.env.E2E_SERVER_LOG ?? "", "utf8")).toContain(`"route":"/live","error":"${PROVOKED[0]!.error}"`);
  });
});

test.describe("a redraw asked for while the first draw is still arriving", () => {
  test("waits for it: the page never holds two copies of the safety panel", async ({ page, scenario }) => {
    // Counts the safety panels in the document at every change to it, from the first byte of the page.
    await page.addInitScript(() => {
      const w = window as unknown as { __panels: number };
      w.__panels = 0;
      new MutationObserver(() => {
        w.__panels = Math.max(w.__panels, document.querySelectorAll('[data-testid="safety-panel"]').length);
      }).observe(document, { childList: true, subtree: true });
    });
    await scenario("stale");
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.getByTestId("live-link")).toContainText("Live updates on");
    await emit();
    await expect(page.locator("#main").getByTestId("safety-panel")).toHaveAttribute("data-overall", "stale");
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => (window as unknown as { __panels: number }).__panels)).toBe(1);
  });
});

test.describe("content security policy", () => {
  for (const path of ["/", "/options", "/live", "/trades", "/no-such-page"]) {
    test(`${path} runs under a nonce policy with nothing blocked`, async ({ page }) => {
      const blocked: string[] = [];
      page.on("console", (m) => {
        if (/content security policy/i.test(m.text())) blocked.push(m.text());
      });
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (e) => console.error(`content security policy: ${e.violatedDirective} ${e.blockedURI}`));
      });
      const res = await page.goto(path);
      const csp = (await res!.headersArray()).filter((h) => h.name.toLowerCase() === "content-security-policy").map((h) => h.value);
      expect(csp).toHaveLength(1);
      expect(csp[0]).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
      expect(csp[0]).not.toContain("unsafe-eval");
      expect(csp[0]).toContain("default-src 'self'");
      // The page's own scripts ran (the stream is open) and the browser refused nothing.
      await expect(page.getByTestId("live-link")).toContainText("Live updates on");
      expect(blocked).toEqual([]);
    });
  }
  test("an api route's answer may load and run nothing", async ({ request }) => {
    const res = await request.get("/api/livez");
    const csp = res.headersArray().filter((h) => h.name.toLowerCase() === "content-security-policy").map((h) => h.value);
    expect(csp).toEqual(["default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"]);
  });
});
