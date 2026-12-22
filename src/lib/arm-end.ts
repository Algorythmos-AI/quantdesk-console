import { nyDate, nyInstant } from "./ny";

// When an arming may end. Kept out of control-form.ts, which the last-resort error screen shares and which imports nothing.

/**
 * The latest an arming may end: 16:30 New York on the day it is made (core's `ARM_LATEST_ET`; the api refuses a later
 * end as ARM_AFTER_1630_ET and an end on another New York day as ARM_NOT_SAME_NY_DAY).
 */
export const ARM_LATEST_NY = { hh: 16, mm: 30 } as const;

/** The instant 16:30 New York of the New York day of `nowMs`; null once that has passed (no arming can be made until the next New York day). */
export function armLatestMs(nowMs: number): number | null {
  const latest = nyInstant(nyDate(nowMs), ARM_LATEST_NY.hh, ARM_LATEST_NY.mm);
  return nowMs < latest ? latest : null;
}

/** Left before the form's review and the owner's code: an arming typed to the last second would be late when sent. */
const ARM_SEND_MARGIN_MS = 120_000;

/**
 * The longest arming, in hours to two places, that still ends by 16:30 New York if sent within two minutes of
 * `nowMs`, and never over 24; null when none does (16:30 has passed, or is under about three minutes away).
 */
export function armMaxHours(nowMs: number): number | null {
  const latest = armLatestMs(nowMs);
  if (latest === null) return null;
  // Counted in hundredths of an hour (36 s) as whole numbers, so 2 h 18 min is 2.3 and not 2.29.
  const h = Math.min(24, Math.floor((latest - nowMs - ARM_SEND_MARGIN_MS) / 36_000) / 100);
  return h > 0 ? h : null;
}

const PAST_LATEST = "It is past 16:30 New York. An arming must end by 16:30 New York on the day it is made, so the api refuses any arming until after midnight New York (ARM_AFTER_1630_ET).";

/**
 * Why an arming of `hours` sent at `nowMs` would be refused for when it ends, in words; null when it would not be
 * (or when `hours` is not a usable figure, which `armProblems` says itself).
 */
export function armEndProblem(nowMs: number, hours: number): string | null {
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return null;
  const latest = armLatestMs(nowMs);
  if (latest === null) return PAST_LATEST;
  if (nowMs + hours * 3_600_000 <= latest) return null;
  const most = armMaxHours(nowMs);
  return most === null
    ? "16:30 New York is minutes away. An arming must end by then (ARM_AFTER_1630_ET), so none can be made now."
    : `That ends after 16:30 New York. An arming must end by 16:30 New York on the day it is made (ARM_AFTER_1630_ET): give ${most} hours or fewer.`;
}

/** What the arm form says under its length field: the longest arming that can be made now, or that none can. */
export function armLengthHint(nowMs: number): string {
  const most = armMaxHours(nowMs);
  if (most !== null) return `An arming must end by 16:30 New York today: ${most} hours or fewer now. The api may hold it to fewer still (the owner's ceiling).`;
  return armLatestMs(nowMs) === null ? PAST_LATEST : "16:30 New York is minutes away. An arming must end by then (ARM_AFTER_1630_ET), so none can be made now.";
}
