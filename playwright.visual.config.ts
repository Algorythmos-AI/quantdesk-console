import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// The visual run: every page, on a phone and on a desktop, compared with a picture made in CI.
//
// The browser, the console server and the mock api all read one fixed instant (test/visual/frozen-clock.mjs and
// `page.clock` in the spec), a Wednesday at 11:00 New York with the market open, away from a month end and from a
// clock change, so the fixtures' times all fall on one New York day.
//
// Pictures are made only in CI's Playwright image (Linux): fonts and antialiasing differ on any other machine.
// To make them again after an intended change of the UI, see test/visual/pages.visual.ts.
export const VISUAL_AT = "2027-01-13T16:00:00Z";
process.env.QD_VISUAL_AT = VISUAL_AT;
const preload = fileURLToPath(new URL("./test/visual/frozen-clock.mjs", import.meta.url));
const frozen = { QD_VISUAL_AT: VISUAL_AT, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${preload}`.trim() };

const servers = Array.isArray(base.webServer) ? base.webServer : base.webServer ? [base.webServer] : [];
const look = { timezoneId: "America/New_York", locale: "en-US", colorScheme: "light" as const };

export default defineConfig({
  ...base,
  testDir: "test/visual",
  testMatch: "**/*.visual.ts",
  // A picture that differs fails at once: a second try proves nothing, and in CI no picture is ever written.
  retries: 0,
  updateSnapshots: process.env.CI ? "none" : "missing",
  // Only CI writes the pictures that are committed (*-linux.png). Any other machine, a Linux workstation too, writes
  // and compares its own (*-local.png, ignored by git), so they are never taken for CI's.
  snapshotPathTemplate: `{testDir}/pictures/{projectName}/{arg}-{platform}${process.env.CI ? "" : "-local"}{ext}`,
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0, threshold: 0.1, animations: "disabled", caret: "hide", scale: "css" } },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], ...look } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...look } },
  ],
  webServer: servers.map((s) => ({ ...s, env: { ...s.env, ...frozen } })),
});
