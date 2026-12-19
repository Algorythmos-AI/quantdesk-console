import { describe, expect, it } from "vitest";
import { buildFixtures, ENGINES, nyDay8, nyDayStart, todayMs } from "../fixtures/data";
import { intentDay } from "@/lib/ny";

// The seeded desk's "today" must be today in New York at any minute, including the minutes after New York midnight,
// when "a minute before now" is yesterday (release #66's CI flaked at 05:04 UTC on exactly that).
const MIDNIGHT = Date.parse("2026-12-19T05:00:00Z"); // 00:00 New York (EST)
const day = (ms: number) => { const d = nyDay8(ms); return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`; };

describe("fixtures are immune to New York midnight", () => {
  it("finds the start of the New York day", () => {
    expect(nyDayStart(MIDNIGHT + 30_000)).toBe(MIDNIGHT);
    expect(nyDayStart(MIDNIGHT + 13 * 3_600_000)).toBe(MIDNIGHT);
  });
  for (const after of [5_000, 30_000, 4 * 60_000, 29 * 60_000, 6 * 3_600_000]) {
    it(`dates every engine's newest session today, ${after / 1000} s after midnight`, () => {
      const now = MIDNIGHT + after;
      expect(nyDay8(todayMs(now, 30 * 60_000))).toBe(nyDay8(now));
      const fx = buildFixtures(now);
      const today = (fx.orders as unknown as { event: { intent_id: string } }[]).filter((o) => intentDay(o.event.intent_id) === day(now));
      expect(today.length).toBe(4 * ENGINES.length);
    });
  }
});
