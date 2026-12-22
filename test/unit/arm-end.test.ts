import { describe, expect, it } from "vitest";
import { armEndProblem, armLatestMs, armLengthHint, armMaxHours } from "@/lib/arm-end";
import { nyInstant } from "@/lib/ny";

// Wednesday 23 Dec 2026 (New York is UTC-5).
const at = (hh: number, mm = 0) => Date.UTC(2026, 11, 23, hh + 5, mm);

describe("New York instants", () => {
  it("finds 16:30 New York in winter and in summer", () => {
    expect(new Date(nyInstant("2026-12-23", 16, 30)).toISOString()).toBe("2026-12-23T21:30:00.000Z");
    expect(new Date(nyInstant("2026-07-01", 16, 30)).toISOString()).toBe("2026-07-01T20:30:00.000Z");
  });
  it("is right on the days the clocks change", () => {
    expect(new Date(nyInstant("2026-03-08", 16, 30)).toISOString()).toBe("2026-03-08T20:30:00.000Z"); // clocks went forward at 02:00
    expect(new Date(nyInstant("2026-11-01", 16, 30)).toISOString()).toBe("2026-11-01T21:30:00.000Z"); // and back
    expect(new Date(nyInstant("2026-03-08", 0, 30)).toISOString()).toBe("2026-03-08T05:30:00.000Z");
  });
});

describe("an arming ends by 16:30 New York on the day it is made", () => {
  it("knows the latest end, and that there is none once it has passed", () => {
    expect(armLatestMs(at(9, 20))).toBe(at(16, 30));
    expect(armLatestMs(at(16, 29))).toBe(at(16, 30));
    expect(armLatestMs(at(16, 30))).toBeNull();
    expect(armLatestMs(at(23, 59))).toBeNull();
    expect(armLatestMs(at(24, 1))).toBe(at(24 + 16, 30)); // after midnight: the next New York day's 16:30
  });
  it("gives the longest arming that still ends in time if sent within two minutes", () => {
    expect(armMaxHours(at(9, 20))).toBe(7.13); // 7 h 10 min less two minutes
    expect(armMaxHours(at(14, 0))).toBe(2.46);
    expect(armMaxHours(at(14, 10))).toBe(2.3); // 2 h 18 min exactly, not 2.29
    expect(armMaxHours(at(16, 27))).toBe(0.01);
    expect(armMaxHours(at(16, 28))).toBeNull();
    expect(armMaxHours(at(17, 0))).toBeNull();
    expect(armMaxHours(at(24, 5))).toBe(16.38); // 00:05: under the form's 24 and under the day's end
  });
  it("lets through an arming that ends at or before 16:30, to the second", () => {
    expect(armEndProblem(at(9, 20), 7)).toBeNull();
    expect(armEndProblem(at(12, 30), 4)).toBeNull();
    expect(armEndProblem(at(12, 30) + 1000, 4)).toMatch(/That ends after 16:30 New York/);
  });
  it("refuses a longer one with the figure to give instead, and the api's code", () => {
    const why = armEndProblem(at(9, 20), 8)!;
    expect(why).toContain("ARM_AFTER_1630_ET");
    expect(why).toContain("give 7.13 hours or fewer");
    expect(armEndProblem(at(9, 20), 24)).toContain("give 7.13 hours or fewer"); // it would end on another New York day
  });
  it("past 16:30, or minutes before it, says no arming can be made now", () => {
    expect(armEndProblem(at(17, 0), 1)).toMatch(/^It is past 16:30 New York/);
    expect(armEndProblem(at(16, 29), 0.5)).toMatch(/minutes away/);
    expect(armLengthHint(at(17, 0))).toMatch(/^It is past 16:30 New York/);
    expect(armLengthHint(at(16, 29))).toMatch(/minutes away/);
    expect(armLengthHint(at(9, 20))).toContain("7.13 hours or fewer now");
  });
  it("says nothing of the end for a length that is not a usable figure: the form says that itself, once", () => {
    for (const h of [NaN, 0, -1, 25]) expect(armEndProblem(at(9, 20), h)).toBeNull();
  });
});
