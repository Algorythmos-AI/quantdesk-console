import { describe, expect, it } from "vitest";
import { nyInstant } from "@/lib/ny";
import { ageAtCheckS, madeAt, sessionOver, dayParam, dayWords, figure, nextSession, olderDays, plain, radarStatus, sessionOf, type RadarRead } from "@/lib/radar";

const DAY = "2027-01-13";
const at = (hh: number, mm: number, day = DAY) => nyInstant(day, hh, mm);
const iso = (ms: number) => new Date(ms).toISOString();
const got = (hh: number, mm: number, day = DAY): RadarRead => ({ kind: "here", asOf: iso(at(hh, mm, day)) });
const NONE: RadarRead = { kind: "none" };
const FAILED: RadarRead = { kind: "failed" };
const status = (read: RadarRead, nowMs: number, over: Partial<Parameters<typeof radarStatus>[0]> = {}) => radarStatus({ day: DAY, today: DAY, nowMs, read, session: "open", ...over });

describe("today's edition", () => {
  it("is on time when it was made before the clone first looks for it, at 06:45 New York", () => {
    expect(status(got(5, 36), at(9, 0)).state).toBe("on_time");
    expect(status(got(6, 45), at(9, 0)).state).toBe("on_time");
  });
  it("is late from then on, and too late once the clone has stopped looking, at 07:45", () => {
    expect(status(got(6, 46), at(9, 0)).state).toBe("late");
    expect(status(got(7, 45), at(9, 0)).state).toBe("late");
    expect(status(got(7, 46), at(9, 0)).state).toBe("too_late");
    expect(status(got(7, 46), at(9, 0)).tone).not.toBe("good");
  });
  it("is too old when it would be more than six hours old at the 08:55 check", () => {
    expect(status(got(2, 55), at(9, 0)).state).toBe("on_time");
    expect(status(got(2, 54), at(9, 0)).state).toBe("too_early");
    expect(status(got(18, 0, "2027-01-12"), at(9, 0)).state).toBe("too_early");
  });
  it("whose time cannot be read, or lies ahead of the clock, is never on time", () => {
    for (const asOf of [null, "", "soon", "2027-01-13", "2027-13-45T05:36:00Z", iso(at(9, 30))]) {
      const s = status({ kind: "here", asOf }, at(9, 0));
      expect(s.state, String(asOf)).toBe("time_unknown");
      expect(s.unknown).toBe(true);
    }
  });
  it("is not due, then late, then missing, when the api says it holds none", () => {
    expect(status(NONE, at(0, 5)).state).toBe("not_due");
    expect(status(NONE, at(6, 44)).state).toBe("not_due");
    expect(status(NONE, at(6, 45)).state).toBe("awaited");
    expect(status(NONE, at(7, 44)).state).toBe("awaited");
    expect(status(NONE, at(7, 45)).state).toBe("missing");
    expect(status(NONE, at(20, 0)).tone).toBe("bad");
  });
  it("is none due on a closed day, whatever weekday it is", () => {
    expect(status(NONE, at(9, 0), { session: "closed" }).state).toBe("none_due");
  });
  it("is not known when the read failed, and when there is none and the calendar cannot say if one was due", () => {
    for (const session of ["open", "closed", "not_known"] as const) expect(status(FAILED, at(9, 0), { session }).state).toBe("not_known");
    expect(status(NONE, at(9, 0), { session: "not_known" }).state).toBe("not_known");
  });
  it("made for a closed day says the two do not agree, and is not on time", () => {
    const s = status(got(5, 36), at(9, 0), { session: "closed" });
    expect(s.state).toBe("closed_day");
    expect(s.tone).toBe("warn");
  });
  it("draws only an edition in time in green, and each state in its own word", () => {
    const rows: [RadarRead, number, Partial<Parameters<typeof radarStatus>[0]>, string, string, string][] = [
      [got(5, 36), at(9, 0), {}, "on_time", "good", "Made on time"],
      [got(5, 36), at(9, 0), { session: "not_known" }, "on_time", "info", "Made by 06:45"],
      [got(7, 0), at(9, 0), {}, "late", "warn", "Made late"],
      [got(8, 0), at(9, 0), {}, "too_late", "bad", "Made too late"],
      [got(1, 0), at(9, 0), {}, "too_early", "warn", "Too old"],
      [got(5, 36), at(9, 0), { session: "closed" }, "closed_day", "warn", "No session"],
      [{ kind: "here", asOf: null }, at(9, 0), {}, "time_unknown", "warn", "Time not known"],
      [NONE, at(6, 0), {}, "not_due", "neutral", "Not here yet"],
      [NONE, at(7, 0), {}, "awaited", "warn", "Late"],
      [NONE, at(8, 0), {}, "missing", "bad", "Missing"],
      [NONE, at(8, 0), { session: "closed" }, "none_due", "neutral", "None due"],
      [NONE, at(8, 0), { today: "2027-01-14" }, "none_stored", "warn", "None stored"],
      [FAILED, at(8, 0), {}, "not_known", "warn", "Not known"],
    ];
    for (const [read, now, over, state, tone, word] of rows) expect(status(read, now, over), word).toMatchObject({ state, tone, word });
  });
  it("reads every spelling of a time the api takes, and no date that does not exist", () => {
    const now = Date.parse("2027-03-02T14:00:00Z");
    const t = Date.parse("2027-03-02T10:36:00Z");
    for (const s of ["2027-03-02T10:36:00Z", "2027-03-02t10:36:00z", "2027-03-02 05:36:00-0500", "2027-03-02T05:36-05:00"]) expect(madeAt(s, now), s).toBe(t);
    for (const s of ["2027-02-30T10:36:00Z", "2027-03-02T25:36:00Z", "2027-03-02T10:36:00+99:99", "2027-03-02T10:36:00"]) expect(madeAt(s, now), s).toBeNull();
  });
  it("counts 06:45 New York in winter and in summer time, against instants written out by hand", () => {
    for (const [day, onTime, late] of [["2027-03-12", "2027-03-12T11:45:00Z", "2027-03-12T11:46:00Z"], ["2027-03-15", "2027-03-15T10:45:00Z", "2027-03-15T10:46:00Z"], ["2027-11-08", "2027-11-08T11:45:00Z", "2027-11-08T11:46:00Z"]] as const) {
      const s = (asOf: string) => radarStatus({ day, today: day, nowMs: Date.parse(`${day}T15:00:00Z`), read: { kind: "here", asOf }, session: "open" }).state;
      expect([s(onTime), s(late)], day).toEqual(["on_time", "late"]);
    }
  });
  it("judges the hours by New York's clock on both sides of a clock change", () => {
    for (const day of ["2027-03-15", "2027-07-06", "2027-11-08"]) {
      expect(radarStatus({ day, today: day, nowMs: at(9, 0, day), read: got(6, 45, day), session: "open" }).state).toBe("on_time");
      expect(radarStatus({ day, today: day, nowMs: at(9, 0, day), read: got(6, 46, day), session: "open" }).state).toBe("late");
    }
  });
});

describe("another day's edition", () => {
  it("none stored for a past day is said so, with no lateness worked out", () => {
    expect(status(NONE, at(9, 0, "2027-01-20"), { today: "2027-01-20" }).state).toBe("none_stored");
    expect(status(NONE, at(9, 0, "2027-01-20"), { today: "2027-01-20", session: "not_known" }).state).toBe("none_stored");
    expect(status(NONE, at(9, 0, "2027-01-20"), { today: "2027-01-20", session: "closed" }).state).toBe("none_due");
  });
  it("none for a day to come is not made yet, and promised only where the calendar gives a session", () => {
    expect(status(NONE, at(9, 0, "2027-01-12"), { today: "2027-01-12", session: "open" }).state).toBe("not_due");
    expect(status(NONE, at(9, 0, "2027-01-12"), { today: "2027-01-12", session: "not_known" }).state).toBe("not_known");
  });
  it("one of a day no calendar here holds is judged by its time, never in green, and says the calendar is silent", () => {
    const s = status(got(5, 36), at(9, 0), { session: "not_known" });
    expect(s.state).toBe("on_time");
    expect(s.tone).not.toBe("good");
    expect(s.sentence).toContain("does not say whether New York trades");
    expect(status(got(5, 36), at(9, 0)).tone).toBe("good");
  });
});

describe("the day asked for", () => {
  it("is a real date or it is refused before any read", () => {
    expect(dayParam(undefined)).toEqual({ kind: "today" });
    expect(dayParam("")).toEqual({ kind: "today" });
    expect(dayParam("2027-01-13")).toEqual({ kind: "day", day: "2027-01-13" });
    for (const bad of ["2027-02-30", "2027-1-3", "13/01/2027", "2027-01-13\n", "../control/state", ["2027-01-13", "2027-01-12"], "0000-01-01"]) expect(dayParam(bad), String(bad)).toEqual({ kind: "bad" });
  });
});

describe("the session calendar", () => {
  const cal = (days: [string, boolean][]) => ({ days: days.map(([date, open]) => ({ date, open: open ? `${date}T09:30:00-05:00` : null, close: open ? `${date}T16:00:00-05:00` : null, half_day: false })) });
  it("says open or closed for a day it holds, and not known for any other", () => {
    const c = cal([["2027-01-15", true], ["2027-01-16", false]]);
    expect(sessionOf([c], "2027-01-15")).toBe("open");
    expect(sessionOf([null, c], "2027-01-16")).toBe("closed");
    expect(sessionOf([c], "2027-01-18")).toBe("not_known");
    expect(sessionOf([null, null], "2027-01-15")).toBe("not_known");
  });
  it("lists the session days before a day, newest first, closed days left out", () => {
    const c = cal([["2027-01-14", true], ["2027-01-15", true], ["2027-01-16", false], ["2027-01-17", false], ["2027-01-18", false], ["2027-01-19", true]]);
    expect(olderDays(c, "2027-01-19")).toEqual(["2027-01-15", "2027-01-14"]);
    expect(olderDays(null, "2027-01-19")).toBeNull();
  });
  it("names the next session that has not opened yet, over a long weekend too, and none it does not hold", () => {
    const c = cal([["2027-01-15", true], ["2027-01-16", false], ["2027-01-17", false], ["2027-01-18", false], ["2027-01-19", true]]);
    expect(nextSession(c, at(9, 0, "2027-01-15"))).toBe("2027-01-15");
    expect(nextSession(c, at(9, 30, "2027-01-15"))).toBe("2027-01-19");
    expect(nextSession(c, at(9, 30, "2027-01-19"))).toBeNull();
    expect(nextSession(null, at(9, 0))).toBeNull();
  });
  it("gives a day of another year its year", () => {
    expect(dayWords("2027-01-12", "2027-01-13")).toBe("Tue, Jan 12");
    expect(dayWords("2026-01-13", "2027-01-13")).toBe("Tue, Jan 13, 2026");
  });
  it("says today's session is over from its close, and never without a calendar", () => {
    const c = cal([["2027-01-15", true]]);
    expect(sessionOver(c, "2027-01-15", at(15, 59, "2027-01-15"))).toBe(false);
    expect(sessionOver(c, "2027-01-15", at(16, 0, "2027-01-15"))).toBe(true);
    expect(sessionOver(null, "2027-01-15", at(20, 0, "2027-01-15"))).toBe(false);
  });
  it("works out the age at the 08:55 check", () => {
    expect(ageAtCheckS(DAY, at(5, 36))).toBe(3 * 3600 + 19 * 60);
  });
});

describe("a document's words", () => {
  it("lose what can reorder, hide or stack them, and keep their lines", () => {
    expect(plain("up \u202E12.50\u202C now")).toBe("up 12.50 now");
    expect(plain("A\u200BA\u00ADA\u2066B\u2069\u0007")).toBe("AAAB");
    expect(plain("one\r\ntwo\u2028three\n\n\n\n\nfour")).toBe("one\ntwo\nthree\n\nfour");
    expect(plain(`e${"\u0301".repeat(40)}`)!.length).toBeLessThan(5);
    expect(plain("tag\u{E0041}\u{E0042}")).toBe("tag");
    expect(plain(" \u200B \n ")).toBeNull();
    expect(plain(null)).toBeNull();
    expect(plain(12)).toBeNull();
  });
  it("keep markup as the characters they are: nothing here makes a tag or a link", () => {
    expect(plain('<a href="javascript:x">go</a>')).toBe('<a href="javascript:x">go</a>');
  });
});

describe("a document's figures", () => {
  it("are finite and of a size a price can be, or are not read", () => {
    expect(figure(12.5)).toBe(12.5);
    expect(figure(-3)).toBe(-3);
    for (const v of [null, undefined, "12", NaN, Infinity, 1e300, -1e12]) expect(figure(v)).toBeNull();
  });
});

describe("a document's words", () => {
  it("keeps two figures apart whatever breaks the line between them", () => {
    for (const c of ["\n", "\r\n", "\u000B", "\u000C", "\u0085", "\u2028", "\u2029"]) expect(plain(`10${c}12`)).toBe("10\n12");
  });
  it("cannot reorder the figures beside them, or hide", () => {
    expect(plain("\u05D0\u05D1 10 - 12")).toBe("\uFFFD\uFFFD 10 - 12");
    expect(plain("\u0627 3 of 5")).toBe("\uFFFD 3 of 5");
    for (const c of ["\u034F", "\u17B4", "\u180B", "\u2800", "\u{1D173}", "\u{1BCA0}", "\u{13430}", "\uFFF0", "\uE000"]) expect(plain(c), c.codePointAt(0)!.toString(16)).toBeNull();
    expect(plain("Up 2%, caf\u00E9 \u2013 \u20AC5\nnext")).toBe("Up 2%, caf\u00E9 \u2013 \u20AC5\nnext");
  });
});
