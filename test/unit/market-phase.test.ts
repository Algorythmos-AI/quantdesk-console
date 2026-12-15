import { describe, expect, it } from "vitest";
import { marketPlan, marketView } from "@/lib/market-phase";
import type { Calendar } from "@/lib/types";

// Mon 2026-12-14 to Mon 2026-12-21, New York in winter (UTC-5); Thu the 24th would be a half day, Fri the 25th closed.
const day = (date: string, open: string | null, close: string | null, half = false) => ({ date, open: open && `${date}T${open}-05:00`, close: close && `${date}T${close}-05:00`, half_day: half });
const week: Calendar = {
  schema: "quantdesk/calendar@1",
  as_of: "2026-12-14T12:00:00Z",
  from: "2026-12-14",
  to: "2026-12-21",
  days: [
    day("2026-12-14", "09:30:00", "16:00:00"),
    day("2026-12-15", "09:30:00", "16:00:00"),
    day("2026-12-16", "09:30:00", "13:00:00", true),
    day("2026-12-17", "09:30:00", "16:00:00"),
    day("2026-12-18", "09:30:00", "16:00:00"),
    day("2026-12-19", null, null),
    day("2026-12-20", null, null),
    day("2026-12-21", "09:30:00", "16:00:00"),
  ],
};
const at = (iso: string) => Date.parse(iso);

describe("the market phase in the strip, from the session calendar", () => {
  it("open, counting down to the close", () => {
    const p = marketPlan(week, at("2026-12-15T10:47:00-05:00"));
    expect(marketView(p, 0)).toEqual({ state: "open", word: "Market open", next: "closes in 5 h 13 min" });
    expect(marketView(p, 60).next).toBe("closes in 5 h 12 min");
  });
  it("turns closed at the close while the page is open, and counts to the next open", () => {
    const p = marketPlan(week, at("2026-12-15T15:59:00-05:00"));
    expect(marketView(p, 61)).toEqual({ state: "closed", word: "Market closed", next: "opens in 17 h 29 min" });
  });
  it("says a half day, and counts days over a weekend", () => {
    expect(marketView(marketPlan(week, at("2026-12-16T10:00:00-05:00")), 0)).toEqual({ state: "open", word: "Market open, half day", next: "closes in 3 h 00 min" });
    expect(marketView(marketPlan(week, at("2026-12-18T17:00:00-05:00")), 0)).toEqual({ state: "closed", word: "Market closed", next: "opens in 2 d 16 h" });
  });
  it("is not known with no calendar, or when today is not in it", () => {
    expect(marketView(marketPlan(null, at("2026-12-15T10:00:00-05:00")), 0).word).toBe("Market hours not known");
    expect(marketView(marketPlan(week, at("2026-12-23T10:00:00-05:00")), 0).state).toBe("unknown");
  });
  it("is not known for today when today's session cannot be read", () => {
    const bad: Calendar = { ...week, days: [{ date: "2026-12-15", open: "2026-12-15T09:30:00-05:00", close: null, half_day: false }] };
    expect(marketView(marketPlan(bad, at("2026-12-15T10:00:00-05:00")), 0).state).toBe("unknown");
  });
  it("past the last day the calendar covers, is not known: never a guess", () => {
    const one: Calendar = { ...week, to: "2026-12-15", days: [week.days[1]!] };
    const p = marketPlan(one, at("2026-12-15T15:00:00-05:00"));
    expect(marketView(p, 0)).toEqual({ state: "open", word: "Market open", next: "closes in 1 h 00 min" });
    // After the close nothing is covered beyond the day, so the next open is not said.
    expect(marketView(p, 3700)).toEqual({ state: "closed", word: "Market closed", next: null });
    expect(marketView(p, 5 * 3600).state).toBe("unknown");
  });
  it("a gap in the days ends the cover there", () => {
    const gap: Calendar = { ...week, days: [week.days[0]!, week.days[2]!] };
    const p = marketPlan(gap, at("2026-12-14T17:00:00-05:00"));
    expect(marketView(p, 0).next).toBeNull();
  });
});
