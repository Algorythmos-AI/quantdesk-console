import type { Tone } from "./safety";
import { nyInstant, nyStamp } from "./ny";
import type { Calendar } from "./types";

// The pre-market radar: which edition a day should have, whether it was made in time, and what may be drawn of the
// words and figures in it. Everything here is worked out from values handed in, so a test can stand at any minute.
//
// The hours are the options clone's own (quantdesk-options-clone jobs.yaml, radar_select.py and pipeline_check.py),
// copied and never read at run time: it first reads the radar at 06:45 New York, reads again until 07:45 while the
// edition is missing or does not fit, and its check at 08:55 fails one that is more than six hours old and warns the owner.
// What the clone did on a given day is not served to the console: the sentences below speak of its timetable only.
export const FIRST_READ = [6, 45] as const;
export const LAST_READ = [7, 45] as const;
export const CHECK_AT = [8, 55] as const;
export const CHECK_MAX_AGE_H = 6;
/** How far ahead of the console's clock an edition's own time may be and still be read as a time that has happened.
 * The api allows ten minutes; a time up to that far ahead reads "not known" here until it has passed. */
const AHEAD_MS = 60_000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Whether `s` is a date that exists. */
export function isDay(s: string): boolean {
  if (!DAY.test(s) || s.length !== 10 || s < "2000") return false;
  const t = Date.parse(`${s}T12:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** A day in words, with its year when that is not this year's: "Tue, Jan 12" alone would read as the last one. */
export const dayWords = (day: string, today: string): string => (day.slice(0, 4) === today.slice(0, 4) ? nyStamp(day) : `${nyStamp(day)}, ${day.slice(0, 4)}`);

/** The `day` of the page's address: none (today's edition), a date that exists, or neither, which is never read. */
export function dayParam(v: string | string[] | undefined): { kind: "today" } | { kind: "day"; day: string } | { kind: "bad" } {
  if (v === undefined || v === "") return { kind: "today" };
  return typeof v === "string" && isDay(v) ? { kind: "day", day: v } : { kind: "bad" };
}

type Days = Pick<Calendar, "days">;
export type Session = "open" | "closed" | "not_known";

/** Whether New York trades on `day`, by the calendars that were read. A day none of them holds is not known: no weekday guess. */
export function sessionOf(calendars: readonly (Days | null)[], day: string): Session {
  for (const c of calendars) {
    const row = c?.days.find((d) => d.date === day);
    if (row) return row.open === null ? "closed" : "open";
  }
  return "not_known";
}

/** The session days before `day` that the calendar holds, newest first; null when it could not be read. */
export function olderDays(cal: Days | null, day: string): string[] | null {
  return cal === null ? null : cal.days.filter((d) => d.open !== null && d.date < day).map((d) => d.date).sort().reverse();
}

/** The first session that opens after `nowMs`, by the calendar; null when it holds none or was not read. */
export function nextSession(cal: Days | null, nowMs: number): string | null {
  return cal?.days.filter((d) => d.open !== null && Date.parse(d.open) > nowMs).map((d) => d.date).sort()[0] ?? null;
}

/** How old an edition made at `madeMs` is at the 08:55 check of its day, in seconds: the check allows six hours. */
export const ageAtCheckS = (day: string, madeMs: number): number => Math.round((nyInstant(day, ...CHECK_AT) - madeMs) / 1000);

/** The spellings of an instant the api takes: a "T" or a space, "Z" in either case, an offset with or without its colon. */
const INSTANT = /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)([Zz]|[+-]\d{2}:?\d{2})$/;
/** When an edition says it was made, in ms; null for none, for one that is no instant, and for one still to come. */
export function madeAt(asOf: string | null, nowMs: number): number | null {
  const m = INSTANT.exec(asOf ?? "");
  // A date that does not exist (30 February) is refused here: Date.parse would read it as a day in March.
  if (!m || !isDay(m[1]!)) return null;
  const zone = m[3]!.toUpperCase();
  const t = Date.parse(`${m[1]}T${m[2]}${zone === "Z" || zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`}`);
  return Number.isFinite(t) && t <= nowMs + AHEAD_MS ? t : null;
}

/** Whether today's session has closed, by the calendar; false when it does not say. */
export function sessionOver(cal: Days | null, today: string, nowMs: number): boolean {
  const close = cal?.days.find((d) => d.date === today)?.close ?? null;
  return close !== null && nowMs >= Date.parse(close);
}

/** How a day's edition was read: it is here, the api holds none (its own NO_EDITION), or it is not known. */
export type RadarRead = { kind: "here"; asOf: string | null } | { kind: "none" } | { kind: "failed" };

export type RadarState = "on_time" | "late" | "too_late" | "too_early" | "time_unknown" | "closed_day" | "not_due" | "awaited" | "missing" | "none_due" | "none_stored" | "not_known";

export interface RadarStatus {
  state: RadarState;
  tone: Tone;
  unknown: boolean;
  word: string;
  sentence: string;
}

const say = (state: RadarState, tone: Tone, word: string, sentence: string, unknown = false): RadarStatus => ({ state, tone, unknown, word, sentence });

const EARLIER = "An earlier one of the same day may have been there: the api serves only the newest.";
/**
 * Whether the edition of `day` is there and was made in time. It speaks of when the edition says it was made: the api
 * does not serve when it arrived.
 */
export function radarStatus({ day, today, nowMs, read, session }: { day: string; today: string; nowMs: number; read: RadarRead; session: Session }): RadarStatus {
  if (read.kind === "failed") return say("not_known", "warn", "Not known", "This edition could not be read, so it is not known whether it is there.", true);
  const first = nyInstant(day, ...FIRST_READ);
  const last = nyInstant(day, ...LAST_READ);
  if (read.kind === "none") {
    if (session === "closed") return say("none_due", "neutral", "None due", "New York has no session on this day, so no radar is due.");
    if (day < today) {
      if (session === "open") return say("none_stored", "warn", "None stored", "New York had a session on this day, and the api holds no radar for it.");
      return say("none_stored", "neutral", "None stored", "The api holds no radar for this day, and the calendar here does not say whether one was due.");
    }
    if (day > today) {
      if (session === "open") return say("not_due", "neutral", "Not made yet", "This day is still to come. Its radar is due that morning.");
      return say("not_known", "warn", "Not known", "This day is still to come, and the calendar here does not say whether New York trades then.", true);
    }
    if (session === "not_known") return say("not_known", "warn", "Not known", "The api holds no radar for today, and the session calendar does not say whether New York trades today.", true);
    if (nowMs < first) return say("not_due", "neutral", "Not here yet", "It is not late: the options clone first looks for it at 06:45 New York.");
    if (nowMs < last) return say("awaited", "warn", "Late", "It was due by 06:45 New York. By its timetable the options clone keeps looking until 07:45.");
    return say("missing", "bad", "Missing", "It is not here, and by its timetable the options clone stops looking for it at 07:45 New York.");
  }
  const made = madeAt(read.asOf, nowMs);
  if (made === null) return say("time_unknown", "warn", "Time not known", "The edition is here, but the time it was made is missing, cannot be read or is still to come. Do not take it as fresh.", true);
  if (session === "closed") return say("closed_day", "warn", "No session", "An edition is here, but the calendar says New York has no session on this day.");
  // A day no calendar here holds: the time can be judged, and that there was a session cannot, so nothing turns green.
  const unsaid = session === "not_known" ? " The calendar here does not say whether New York trades on this day." : "";
  const check = nyInstant(day, ...CHECK_AT);
  if (made < check - CHECK_MAX_AGE_H * 3_600_000) return say("too_early", "warn", "Too old", `It was made more than 6 hours before 08:55 New York. The options clone's check at that time fails an edition this old and warns the owner.${unsaid}`);
  if (made <= first) return say("on_time", unsaid ? "info" : "good", unsaid ? "Made by 06:45" : "Made on time", `It was made before the options clone first looks for it, at 06:45 New York.${unsaid}`);
  if (made <= last) return say("late", "warn", "Made late", `It was made after 06:45 New York, when the options clone first looks, and before 07:45, when it stops looking. ${EARLIER}${unsaid}`);
  return say("too_late", "bad", "Made too late", `It was made after 07:45 New York, when the options clone stops looking for it. ${EARLIER}${unsaid}`);
}

// Characters that change how other characters are drawn, or are drawn as nothing: controls, formats, zero-width marks,
// the marks that turn the writing direction, private and unassigned ones. A document's words must read as what they are.
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800]/gu;
/**
 * Letters written from right to left. The brief is in English, and one such letter reorders the figures beside it, the
 * console's own too ("3 of 5" is drawn as "5 of 3"), so each is drawn as the mark for a character that is not shown.
 */
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFE\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/gu;

/** A document's text as plain words, or null when there are none. It is drawn as text only, never as markup or a link. */
export function plain(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v
    .replace(/\r\n?|[\u000B\u000C\u0085\u2028\u2029]/g, "\n")
    .replace(/\t/g, " ")
    .split("\n").map((l) => l.replace(UNSEEN, "").replace(RIGHT_TO_LEFT, "\uFFFD")).join("\n")
    .replace(/(\p{M}{2})\p{M}+/gu, "$1")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s === "" ? null : s;
}

/** No price or percentage is near these: a figure past them is a fault in the document, and would not fit its cell. */
export const PRICE_BELOW = 1_000_000;
export const PCT_BELOW = 10_000;
export function figure(v: unknown, below = PRICE_BELOW): number | null {
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) < below ? v : null;
}
