import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// The browser tests run the real built console (the standalone server the image runs) against a local mock api
// that the runner starts. The console's key is a random file made for this run: no key is ever written down.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const API_PORT = Number(process.env.MOCK_API_PORT ?? 8100);
const dir = (process.env.E2E_DIR ??= mkdtempSync(join(tmpdir(), "qd-e2e-")));
const keyFile = join(dir, "qd_console_key");
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("hex"), { mode: 0o600 });
process.env.E2E_SERVER_LOG ??= join(dir, "console.log");

export default defineConfig({
  testDir: "test/e2e",
  globalTeardown: "./test/e2e/global-teardown.ts",
  // The mock api holds one scenario at a time, so tests run one after another.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // What Cloudflare Access adds to every request in production.
    extraHTTPHeaders: { "cf-access-jwt-assertion": "e2e.access.token" },
    trace: "retain-on-failure",
  },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"] } },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: [
    {
      command: "node --experimental-strip-types test/mock-api/server.ts",
      url: `http://127.0.0.1:${API_PORT}/livez`,
      env: { MOCK_API_PORT: String(API_PORT), MOCK_KEY_FILE: keyFile },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: "node test/e2e/run-console.mjs",
      url: `http://127.0.0.1:${PORT}/api/livez`,
      // The tests change the mock api's answers from one test to the next: no calendar answer is kept between draws.
      env: { PORT: String(PORT), QD_API_URL: `http://127.0.0.1:${API_PORT}`, QD_SECRETS_DIR: dir, QD_CALENDAR_KEEP_S: "0", E2E_SERVER_LOG: process.env.E2E_SERVER_LOG },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
