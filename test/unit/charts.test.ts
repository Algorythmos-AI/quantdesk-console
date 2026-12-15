import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { niceTicks, RBars, RCurveChart, SessionBars, tickText, valueLabelClass, valueText } from "@/components/charts";
import { rCurve } from "@/lib/r-curve";

describe("chart ticks", () => {
  it("cover the range on round steps, with zero marked whenever it is inside", () => {
    expect(niceTicks(0, 10)).toEqual([0, 5, 10]);
    const t = niceTicks(-3.2, 7.9);
    expect(t[0]).toBeLessThanOrEqual(-3.2);
    expect(t.at(-1)).toBeGreaterThanOrEqual(7.9);
    expect(t).toContain(0);
    const step = t[1]! - t[0]!;
    expect([1, 2, 5, 10]).toContain(Number((step / 10 ** Math.floor(Math.log10(step))).toPrecision(3)));
    for (let i = 1; i < t.length; i++) expect(t[i]! - t[i - 1]!).toBeCloseTo(step, 9);
  });

  it("stay readable for small and flat ranges", () => {
    expect(niceTicks(0.9, 0.93)).toContain(0.92);
    expect(niceTicks(4, 4)).toEqual(expect.arrayContaining([4]));
    expect(niceTicks(0, 0)).toContain(0);
    expect(niceTicks(Number.NaN, 1)).toEqual([]);
    for (const [lo, hi] of [[0, 1], [-1, 1], [0, 37], [-120, 5], [0.001, 0.004]] as const) {
      const t = niceTicks(lo, hi);
      expect(t.length).toBeGreaterThanOrEqual(2);
      expect(t.length).toBeLessThanOrEqual(8);
    }
  });

  it("say a value with the decimals its step needs and a true minus", () => {
    expect(tickText(-2, 1, "R")).toBe("−2R");
    expect(tickText(0.5, 0.5, "R")).toBe("0.5R");
    expect(tickText(0.92, 0.01)).toBe("0.92");
    expect(tickText(-0, 1)).toBe("0");
    expect(tickText(1000, 500)).toBe("1000");
  });

  it("say a bar's own value without decimals it does not have", () => {
    expect(valueText(4, 1)).toBe("4");
    expect(valueText(1.5, 1)).toBe("1.5");
    expect(valueText(-0.5, 1)).toBe("−0.5");
    expect(valueText(0.913, 0.01)).toBe("0.913");
    expect(valueText(0.92, 0.01)).toBe("0.92");
  });

  it("put value labels on bars only when they fit", () => {
    expect(valueLabelClass(6)).toBe("");
    expect(valueLabelClass(7)).toBe("hidden sm:block");
    expect(valueLabelClass(11)).toBe("hidden sm:block");
    expect(valueLabelClass(12)).toBe("hidden lg:block");
    expect(valueLabelClass(20)).toBe("hidden lg:block");
    expect(valueLabelClass(21)).toBeNull();
  });
});

describe("charts", () => {
  const curve = rCurve([1.5, -1, 2, -0.5, 0.75].map((r) => ({ r, day: "2026-12-10" })));

  it("label the value axis in R as text, not as drawing", () => {
    const out = renderToStaticMarkup(h(RCurveChart, { curve }));
    expect(out).toContain('role="img"');
    expect(out).toContain("Running R after");
    expect(out).toMatch(/data-tick="true"[^>]*>0R</);
    expect(out).toContain("trade 1");
    expect(out).not.toContain("<text");
    expect(out).toContain('preserveAspectRatio="none"');
    expect(out).toContain('vector-effect="non-scaling-stroke"');
  });

  it("label each of a few bars with its value, signed", () => {
    const out = renderToStaticMarkup(h(SessionBars, { title: "Slippage", points: [{ session: "2026-12-10", value: 1.5 }, { session: "2026-12-11", value: -0.5 }] }));
    expect(out.match(/data-value-label/g)?.length).toBe(2);
    expect(out).toContain("−0.5");
    expect(out).toContain("2026-12-10");
    expect(out).toContain("2026-12-11");
  });

  it("drop value labels when bars are too many to label", () => {
    const many = rCurve(Array.from({ length: 30 }, (_, i) => ({ r: i % 3 === 0 ? -1 : 1.2, day: "2026-12-10" })));
    expect(many.points).toHaveLength(30);
    expect(renderToStaticMarkup(h(RBars, { curve: many }))).not.toContain("data-value-label");
  });
});
