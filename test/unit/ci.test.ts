import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("the browser tests in CI", () => {
  const ci = read(".github/workflows/ci.yml");
  const pkg = JSON.parse(read("package.json")) as { devDependencies: Record<string, string>; scripts: Record<string, string> };

  it("run in Playwright's image at the version the tests are written for, pinned by digest", () => {
    const images = [...ci.matchAll(/image: mcr\.microsoft\.com\/playwright:v([0-9.]+)-[a-z]+@sha256:[0-9a-f]{64}\n/g)];
    expect(images.length, "the container image of `checks` and of `browser`").toBe(2);
    expect(images[1]![0]).toBe(images[0]![0]);
    expect(images[0]![1]).toBe(pkg.devDependencies["@playwright/test"]);
  });
  it("fetch no browser and no OS package during the run", () => {
    expect(ci).not.toMatch(/playwright install/);
  });
  it("run every project whole, each half of it once, and every job keeps its time limit", () => {
    expect(ci).toMatch(/run: pnpm test:e2e --only=\$\{\{ matrix\.only \}\} --shard=\$\{\{ matrix\.shard \}\}\n/);
    const parts = [...ci.matchAll(/- \{ only: (\w+), shard: (\d+)\/(\d+) \}/g)].map((m) => ({ only: m[1]!, k: Number(m[2]), of: Number(m[3]) }));
    for (const project of ["phone", "desktop", "visual"]) {
      const mine = parts.filter((p) => p.only === project);
      const of = mine[0]?.of ?? 0;
      expect(mine.map((p) => p.of), `${project}: one split`).toEqual(Array(of).fill(of));
      expect(mine.map((p) => p.k).sort(), `${project}: every part, once`).toEqual(Array.from({ length: of }, (_, i) => i + 1));
      expect(of, project).toBeGreaterThan(0);
    }
    expect(pkg.scripts["test:e2e"]).toBe("node test/e2e/run-projects.mjs");
    const runner = read("test/e2e/run-projects.mjs");
    for (const project of ["phone", "desktop"]) expect(runner).toContain(`project: "${project}"`);
    expect(ci.match(/timeout-minutes: \d+/g)).toEqual(["timeout-minutes: 20", "timeout-minutes: 20", "timeout-minutes: 5", "timeout-minutes: 30"]);
  });
  it("are behind the required check `test`, which passes only when every part ran and passed", () => {
    const gate = /\n  test:\n[\s\S]*?\n\n/.exec(ci)![0];
    expect(gate).toMatch(/name: test\n/);
    expect(gate).toMatch(/needs: \[checks, browser\]\n\s+if: always\(\)\n/);
    for (const part of ["checks", "browser"]) expect(gate).toContain(`needs.${part}.result`);
    expect(gate).toContain('test "$CHECKS" = success');
    expect(gate).toContain('test "$BROWSER" = success');
    expect(ci).not.toMatch(/continue-on-error/);
  });
  it("compare every page with its picture, never write one in the run that is checked, and offer the new ones", () => {
    const runner = read("test/e2e/run-projects.mjs");
    expect(runner).toContain('"playwright.visual.config.ts"');
    // Alone, as CI runs it, a visual run that finds no test fails: the flag is only for arguments meant for the other two.
    expect(runner.match(/--pass-with-no-tests/g)).toHaveLength(1);
    expect(runner).toMatch(/only === undefined \? \["--pass-with-no-tests"\] : \[\]/);
    const visual = read("playwright.visual.config.ts");
    expect(visual).toMatch(/updateSnapshots: process\.env\.CI \? "none"/);
    expect(visual).toMatch(/retries: 0/);
    expect(ci).toMatch(/if: failure\(\) && steps\.e2e\.outcome == 'failure' && matrix\.only == 'visual'\n\s+run: pnpm test:visual --update-snapshots=all/);
    expect(ci).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40} /);
  });
});
