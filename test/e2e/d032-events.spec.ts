import { expect, test } from "./fixtures";

// Core 0.4.0 order events as execution #47 sends them. A broker-made OTO stop leg's fills come with no client order
// id of ours: they are the trade's stop fill, never an unknown leg. Every row a broker answer produced carries the
// broker's order in raw: it is never on a page or in what the browser is handed. A refusal shows every code it
// carries, and is marked Fault when any one of them is a fault.
const MARK = "e2e-stream-mark-7c1e";

test.describe("execution #47's rows on the pages", () => {
  test("a broker-made stop leg's fills are the trade's stop fills, and raw is never handed over", async ({ page, scenario }) => {
    await scenario("oto_stop_fill");
    await page.goto("/options");
    const rows = page.getByTestId("fill-row");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("entry");
    for (const i of [1, 2]) {
      await expect(rows.nth(i)).toContainText("protect");
      await expect(rows.nth(i)).not.toContainText("unknown");
    }
    await expect(page.getByTestId("now-state")).not.toContainText(/orphan|error/i);
    const handed = [await page.content()];
    const r = await page.request.get("/api/live/options_clone", { headers: { "sec-fetch-site": "same-origin" } });
    expect(r.status()).toBe(200);
    handed.push(await r.text());
    for (const text of handed) for (const never of [MARK, "filled_at", "b-ostop", "broker_order_id", '"raw"']) expect(text).not.toContain(never);
  });

  test("a refusal shows every code it carries and is a Fault when one of them is", async ({ page, scenario }) => {
    await scenario("refusal_codes");
    await page.goto("/options");
    const refusals = page.getByTestId("refusals");
    await expect(refusals).toContainText("DISARMED_LATCH");
    await expect(refusals).toContainText("LATCH_UNREADABLE");
    await expect(refusals.getByTestId("refusal-fault")).toHaveCount(1);
    await expect(refusals).toContainText("could not be read");
  });
});
