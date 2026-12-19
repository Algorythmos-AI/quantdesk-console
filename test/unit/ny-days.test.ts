import { describe, expect, it } from "vitest";
import { nyDayBefore, arrivalKind } from "@/lib/ny";

describe("nyDayBefore: whole New York calendar days back, never 24-hour blocks", () => {
  it("counts back on the calendar across the spring clock change", () => {
    // 00:30 New York (EDT) on 2026-03-14; the clocks went forward on 2026-03-08.
    const now = Date.parse("2026-03-14T04:30:00Z");
    expect(nyDayBefore(now, 6)).toBe("2026-03-08");
    // Fixed 24-hour blocks would have landed the evening before.
    expect(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(now - 6 * 86_400_000))).toBe("2026-03-07");
  });

  it("counts back on the calendar across the autumn clock change and month and year ends", () => {
    // 23:30 New York (EST) on 2026-11-07; the clocks went back on 2026-11-01.
    expect(nyDayBefore(Date.parse("2026-11-08T04:30:00Z"), 7)).toBe("2026-10-31");
    expect(nyDayBefore(Date.parse("2027-01-02T15:00:00Z"), 2)).toBe("2026-12-31");
    expect(nyDayBefore(Date.parse("2026-12-16T15:00:00Z"), 0)).toBe("2026-12-16");
  });
});

describe("a last arrival is drawn by what it is (never a raw ISO instant)", () => {
  it("draws an instant in New York time, keeps a session day a day, and says never for none", () => {
    expect(arrivalKind("2026-12-19T04:59:12Z")).toBe("instant");
    expect(arrivalKind("2026-12-18")).toBe("day");
    expect(arrivalKind(null)).toBe("never");
    expect(arrivalKind("")).toBe("never");
  });
});
