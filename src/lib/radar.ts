import type { Tone } from "./safety";
import { nyInstant, nyStamp } from "./ny";
import type { Calendar } from "./types";

// The pre-market radar: which edition a day should have, whether it was made in time, and what may be drawn of the
// words and figures in it. Everything here is worked out from values handed in, so a test can stand at any minute.
//
// The hours are the options clone's own (quantdesk-options-clone jobs.yaml, radar_select.py and pipeline_check.py),
// copied and never read at run time: it first reads the radar at 06:45 New York, reads again until 07:45 while the
// edition is missing or does not fit, and at 08:55 refuses one that is more than six hours old.
export const FIRST_READ = [6, 45] as const;
export const LAST_READ = [7, 45] as const;
export const CHECK_AT = [8, 55] as const;
export const CHECK_MAX_AGE_H = 6;
/** How far ahead of the console's clock an edition's own time may be and still be read as a time that has happened. */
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

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** When an edition says it was made, in ms; null for none, for one that is no instant, and for one still to come. */
export function madeAt(asOf: string | null, nowMs: number): number | null {
  const t = asOf !== null && INSTANT.test(asOf) ? Date.parse(asOf) : NaN;
  return Number.isFinite(t) && t <= nowMs + AHEAD_MS ? t : null;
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
    if (day < today) return say("none_stored", "neutral", "None stored", "The api holds no radar for this day.");
    if (day > today) return say("not_due", "neutral", "Not made yet", "This day is still to come. Its radar is made that morning.");
    if (session === "not_known") return say("not_known", "warn", "Not known", "The api holds no radar for today, and the session calendar does not say whether New York trades today.", true);
    if (nowMs < first) return say("not_due", "neutral", "Not here yet", "It is not late: the options clone first looks for it at 06:45 New York.");
    if (nowMs < last) return say("awaited", "warn", "Late", "The options clone is looking for it now, and stops looking at 07:45 New York.");
    return say("missing", "bad", "Missing", "It was not here when the options clone stopped looking for it, at 07:45 New York.");
  }
  const made = madeAt(read.asOf, nowMs);
  if (made === null) return say("time_unknown", "warn", "Time not known", "The edition is here, but the time it was made is missing, cannot be read or is still to come. Do not take it as fresh.", true);
  if (session === "closed") return say("closed_day", "warn", "No session", "An edition is here, but the calendar says New York has no session on this day.");
  const check = nyInstant(day, ...CHECK_AT);
  if (made < check - CHECK_MAX_AGE_H * 3_600_000) return say("too_early", "warn", "Too old", "It was made more than 6 hours before the 08:55 check, which refuses an edition that old.");
  if (made <= first) return say("on_time", "good", "Made on time", "It was made before the options clone first looks for it, at 06:45 New York.");
  if (made <= last) return say("late", "warn", "Made late", "It was made after 06:45 New York, while the options clone was still looking for it (until 07:45).");
  return say("too_late", "bad", "Made too late", "It was made after the options clone stopped looking for it, at 07:45 New York. An earlier one of the same day may have been there: the api serves only the newest.");
}

// Characters that change how other characters are drawn, or are drawn as nothing: controls, zero-width marks, the
// marks that turn the writing direction, tags. A document's words must read as what they are.
const UNSEEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB]|[\u{E0000}-\u{E0FFF}]|\p{Cs}/gu;

/** A document's text as plain words, or null when there are none. It is drawn as text only, never as markup or a link. */
export function plain(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(/\t/g, " ")
    .replace(UNSEEN, "")
    .replace(/(\p{M}{2})\p{M}+/gu, "$1")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s === "" ? null : s;
}

/** No price or percentage is near this: a figure past it is a fault in the document, and would not fit its cell. */
const TOO_BIG = 10_000_000;
export function figure(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) < TOO_BIG ? v : null;
}
