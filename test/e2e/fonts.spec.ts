import { expect, test } from "./fixtures";

// The faces come from the console's own origin under its strict policy (font-src 'self'): a blocked or missing font
// would not throw, the page would just fall back quietly. So this looks at what the browser actually loaded.
test("the page's own sans face loads from this origin, with no policy refusal", async ({ page }) => {
  const refused: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|font/i.test(m.text()) && m.type() === "error") refused.push(m.text());
  });
  const fontUrls: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "font") fontUrls.push(r.url());
  });
  await page.goto("/today");
  await expect(page.locator("h1")).toBeVisible();
  const state = await page.evaluate(async () => {
    await document.fonts.ready;
    const family = getComputedStyle(document.body).fontFamily.split(",")[0]!.trim().replace(/^['"]|['"]$/g, "");
    const faces = [...document.fonts].filter((f) => f.family.replace(/^['"]|['"]$/g, "") === family);
    return { family, loaded: faces.some((f) => f.status === "loaded") };
  });
  expect(state.family).not.toMatch(/^(ui-sans-serif|system-ui|Arial)$/);
  expect(state.loaded, `face ${state.family}`).toBe(true);
  const origin = new URL(page.url()).origin;
  expect(fontUrls.length).toBeGreaterThan(0);
  for (const u of fontUrls) expect(new URL(u).origin).toBe(origin);
  expect(refused).toEqual([]);
});
