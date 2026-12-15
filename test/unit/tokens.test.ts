import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Every pair of colour tokens that the pages put text on, held to WCAG AA (4.5:1) in both schemes, read straight
// from globals.css: a token change that would fail the axe scan fails here first, with the pair named.
const css = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)) out[m[1]!] = m[2]!;
  return out;
}

const light = tokens(css.slice(css.indexOf(":root"), css.indexOf("@media")));
const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
const dark = tokens(css.slice(darkStart, css.indexOf("@theme", darkStart)));

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const SURFACES = ["background", "card", "inset", "raised"];
const PAIRS: [string, string][] = [
  ...SURFACES.flatMap((s) => [["foreground", s], ["muted-foreground", s], ["primary", s]] as [string, string][]),
  ["foreground", "muted"],
  ["muted-foreground", "muted"],
  ["primary-foreground", "primary"],
  ...["good", "warn", "bad", "info"].flatMap((t) => [[t, `${t}-bg`], [t, "card"]] as [string, string][]),
];

describe("colour tokens", () => {
  it("are read from both schemes, the same names in each", () => {
    expect(Object.keys(light).length).toBeGreaterThan(15);
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });

  for (const [name, scheme] of [["light", light], ["dark", dark]] as const) {
    it.each(PAIRS)(`${name}: %s on %s is at least 4.5:1`, (fg, bg) => {
      expect(scheme[fg], fg).toBeDefined();
      expect(scheme[bg], bg).toBeDefined();
      expect(contrast(scheme[fg]!, scheme[bg]!)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
