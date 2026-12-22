// Ported from trading-lab-research@96b66c09 dashboard/src/lib/safety-tiles.ts (nyDate); changes: plus nyTime and the day inside an intent id.
const dateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** The New York calendar date of an instant, YYYY-MM-DD. */
export function nyDate(ms: number): string {
  return dateFmt.format(new Date(ms));
}

/** The New York wall time of an ISO instant, HH:MM:SS, or an em dash when it cannot be read. */
export function nyTime(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? timeFmt.format(new Date(t)) : "—";
}

const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const stampFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/**
 * An ISO instant as the desk reads it: New York day and time to the minute, "Mon, Dec 15, 14:51 New York". The ISO
 * string itself goes in the element's title and dateTime; a time that cannot be read is said so, never guessed.
 */
export function nyStamp(iso: string): string {
  // A date with no time is a day, not midnight UTC: shown as that day, never moved to the evening before in New York.
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (day) {
    const noonUtc = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), 12);
    return Number.isFinite(noonUtc) ? dayFmt.format(new Date(noonUtc)) : "time not readable";
  }
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${stampFmt.format(new Date(t))} New York` : "time not readable";
}

/**
 * The New York calendar day `days` whole days before the New York day of `nowMs`, YYYY-MM-DD. Counted on the calendar,
 * never as 24-hour blocks, so a day that is 23 or 25 hours long (a clock change) never moves the answer by a day.
 */
export function nyDayBefore(nowMs: number, days: number): string {
  const [y, m, d] = nyDate(nowMs).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - days, 12)).toISOString().slice(0, 10);
}

/** Whole days from a YYYY-MM-DD (or an ISO instant's New York day) to the New York day of `nowMs`; null when unreadable. */
export function nyDaysSince(dayOrIso: string, nowMs: number): number | null {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dayOrIso) ? dayOrIso : Number.isFinite(Date.parse(dayOrIso)) ? nyDate(Date.parse(dayOrIso)) : null;
  if (day === null) return null;
  const d = Date.parse(`${day}T12:00:00Z`);
  const today = Date.parse(`${nyDate(nowMs)}T12:00:00Z`);
  if (!Number.isFinite(d)) return null;
  return Math.round((today - d) / 86_400_000);
}

const wallFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** New York's wall clock at an instant, read as if it were UTC: only differences between two of these are used. */
function nyWallAsUtc(ms: number): number {
  const p = Object.fromEntries(wallFmt.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
}

/**
 * The instant New York's clock reads `hh:mm` on the New York day `day` (YYYY-MM-DD). Worked out from New York's own
 * clock at a first guess, so it is right on both sides of a clock change (which is at 02:00, before any time asked here).
 */
export function nyInstant(day: string, hh: number, mm: number): number {
  const [y, m, d] = day.split("-").map(Number);
  const wanted = Date.UTC(y!, m! - 1, d!, hh, mm);
  const guess = wanted + 5 * 3_600_000;
  return guess + (wanted - nyWallAsUtc(guess));
}

/** The session day inside an intent id (`qd-<engine>-YYYYMMDD-<hash>`), as YYYY-MM-DD, or null. */
export function intentDay(intentId: string): string | null {
  const m = /^qd-[a-z][a-z0-9_]{1,23}-(\d{4})(\d{2})(\d{2})-[0-9a-f]{16}$/.exec(intentId);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** What a "last arrival" string is: none, a session day (`YYYY-MM-DD`, drawn as a day), or an instant (drawn in New York). */
export function arrivalKind(last: string | null): "never" | "day" | "instant" {
  if (!last) return "never";
  return /^\d{4}-\d{2}-\d{2}$/.test(last) ? "day" : "instant";
}
