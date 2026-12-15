import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("the browser tests in CI", () => {
  const ci = read(".github/workflows/ci.yml");
  const pkg = JSON.parse(read("package.json")) as { devDependencies: Record<string, string>; scripts: Record<string, string> };

  it("run in Playwright's image at the version the tests are written for, pinned by digest", () => {
    const image = /image: mcr\.microsoft\.com\/playwright:v([0-9.]+)-[a-z]+@sha256:[0-9a-f]{64}\n/.exec(ci);
    expect(image, "the test job's container image").not.toBeNull();
    expect(image![1]).toBe(pkg.devDependencies["@playwright/test"]);
  });
  it("fetch no browser and no OS package during the run", () => {
    expect(ci).not.toMatch(/playwright install/);
  });
  it("run both projects, and the job keeps its time limit", () => {
    expect(ci).toMatch(/run: pnpm test:e2e\n/);
    expect(pkg.scripts["test:e2e"]).toBe("node test/e2e/run-projects.mjs");
    const runner = read("test/e2e/run-projects.mjs");
    for (const project of ["phone", "desktop"]) expect(runner).toContain(`project: "${project}"`);
    expect(ci).toMatch(/timeout-minutes: 20/);
  });
  it("compare every page with its picture, never write one in the run that is checked, and offer the new ones", () => {
    const runner = read("test/e2e/run-projects.mjs");
    expect(runner).toContain('"playwright.visual.config.ts"');
    const visual = read("playwright.visual.config.ts");
    expect(visual).toMatch(/updateSnapshots: process\.env\.CI \? "none"/);
    expect(visual).toMatch(/retries: 0/);
    expect(ci).toMatch(/if: failure\(\) && steps\.e2e\.outcome == 'failure'\n\s+run: pnpm test:visual --update-snapshots=all/);
    expect(ci).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40} /);
  });
});
