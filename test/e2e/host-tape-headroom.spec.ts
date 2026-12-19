import { expect, scan, test } from "./fixtures";

// market-data's `/health` check `tape_headroom` (quantdesk-market-data #56): degraded TAPE_HEADROOM_LOW from the moment
// the tape's buffer reaches half its bound until it is back under a tenth. Host shows it beside the tape recorder, with
// an icon and a word in every state, and never as OK unless a current heartbeat sent it ok (rule 7).
test.describe("Host: market-data's tape headroom", () => {
  const tile = "check-market-data-tape_headroom";
  const meter = "checks-market-data";

  test("a current heartbeat that sends it ok reads OK and counts it", async ({ page }) => {
    await page.goto("/host");
    const t = page.getByTestId(tile);
    await expect(t).toContainText("Tape headroom");
    await expect(t.locator('[data-slot="badge"]')).toHaveAttribute("data-tone", "good");
    await expect(t.locator('[data-slot="badge"]')).toContainText("OK");
    await expect(t.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(page.getByTestId(meter).getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", "8 of 8 checks read OK");
    expect(await scan(page)).toEqual([]);
  });

  test("low headroom reads Degraded with its code, and is not counted OK", async ({ page, scenario }) => {
    await scenario("tape_headroom_low");
    await page.goto("/host");
    const t = page.getByTestId(tile);
    await expect(t.locator('[data-slot="badge"]')).toHaveAttribute("data-tone", "warn");
    await expect(t.locator('[data-slot="badge"]')).toContainText("Degraded");
    await expect(t.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(t).toContainText("tape headroom low");
    await expect(page.getByTestId(meter).getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", "7 of 8 checks read OK");
    expect(await scan(page)).toEqual([]);
  });

  test("a heartbeat without the check (market-data before #56) reads Not reported with an icon, never OK", async ({ page, scenario }) => {
    await scenario("no_tape_headroom");
    await page.goto("/host");
    const t = page.getByTestId(tile);
    await expect(t.locator('[data-slot="badge"]')).toHaveAttribute("data-tone", "neutral");
    await expect(t.locator('[data-slot="badge"]')).toHaveText("Not reported");
    await expect(t.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(t.locator('[data-slot="badge"][data-tone="good"]')).toHaveCount(0);
    await expect(page.getByTestId(meter).getByRole("meter", { name: "Checks that read OK" })).toHaveAttribute("aria-valuetext", "7 of 8 checks read OK");
    await expect(page.getByTestId(meter)).toContainText("1 not reported, so not known to be OK.");
    expect(await scan(page)).toEqual([]);
  });

  test("from a STALE market-data it reads Not known, with what it last said, never OK", async ({ page, scenario }) => {
    await scenario("stale_service");
    await page.goto("/host");
    const t = page.getByTestId(tile);
    await expect(t).toContainText("Not known (service down, STALE)");
    await expect(t).toContainText("last said OK");
    await expect(t.locator('[data-slot="badge"] svg')).toHaveCount(1);
    await expect(t.locator('[data-slot="badge"][data-tone="good"]')).toHaveCount(0);
  });

  test("a failed health read draws no check, and says the host's health is unknown", async ({ page, scenario }) => {
    await scenario("down");
    await page.goto("/host");
    await expect(page.getByTestId("read-failed")).toContainText("Host health: unknown.");
    await expect(page.getByTestId(tile)).toHaveCount(0);
    await expect(page.locator('[data-slot="badge"][data-tone="good"]')).toHaveCount(0);
  });
});
