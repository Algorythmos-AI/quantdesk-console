// Ported from trading-lab-research@96b66c09 dashboard/src/lib/gap-hunter-now.ts (freshnessOf, Source.lateAfterMin); changes: seconds not minutes, judged from the api's own age_s and stale flag, no market-window or weekday assumption (the desk has no calendar source in the api, and a guessed one is not allowed), so a quiet feed is never "asleep".
//
// How old a feed is, judged against its own rhythm. The api says how old a snapshot is (`age_s`) and whether it has
// passed its own limit (`stale`); the console adds the feed's cadence: late after one rhythm, stopped after three.
export type FreshState = "fresh" | "late" | "stopped" | "unknown";

export interface Freshness {
  state: FreshState;
  ageS: number | null;
}

/**
 * Execution publishes a snapshot every 60 s (quantdesk-execution `__main__.py`). The console calls one late after 75 s:
 * one cycle and its slack, so a healthy feed never reads late between two snapshots. The api's own `stale` flag (its
 * `snapshot_stale_s`, 90 s by default) also counts as late here, whatever its figure on the host.
 */
export const SNAPSHOT_LATE_AFTER_S = 75;
/** A snapshot this old has stopped: two missed cycles and more, the api's own limit for execution's health (150 s). */
export const SNAPSHOT_STOPPED_AFTER_S = 150;

/** When a source with this late limit has stopped: the snapshot's own figure, three late limits for any other source. */
const stoppedAfter = (late: number) => (late === SNAPSHOT_LATE_AFTER_S ? SNAPSHOT_STOPPED_AFTER_S : late * 3);

export function freshnessOf(src: { ageS: number | null; stale?: boolean | null; lateAfterS?: number }): Freshness {
  const late = src.lateAfterS ?? SNAPSHOT_LATE_AFTER_S;
  const age = src.ageS;
  if (age === null || !Number.isFinite(age) || age < 0) return { state: "unknown", ageS: null };
  if (age > stoppedAfter(late)) return { state: "stopped", ageS: age };
  if (src.stale === true || age > late) return { state: "late", ageS: age };
  return { state: "fresh", ageS: age };
}

/**
 * The same reading `elapsedS` seconds later, with nothing new heard since: the age has grown by that much, and a
 * reading that was already late stays late. The browser uses it between two redraws, so a badge passes its limit
 * when the limit passes, not when the page is next refreshed.
 */
export function agedBy(f: Freshness, elapsedS: number, lateAfterS?: number): Freshness {
  if (f.state === "unknown" || f.ageS === null) return f;
  const more = Number.isFinite(elapsedS) && elapsedS > 0 ? elapsedS : 0;
  return freshnessOf({ ageS: f.ageS + more, stale: f.state !== "fresh", lateAfterS });
}

/** When something was first seen, on both of the browser's clocks. */
export interface Seen {
  /** `Date.now()`: keeps counting while the computer sleeps, but steps when its time is changed. */
  wallMs: number;
  /** `performance.now()`: never steps back, but may stand still while the computer sleeps or the tab is frozen. */
  monoMs: number;
}

/**
 * Whole seconds since `seen`, read on both clocks: the larger of the two. Either clock alone can make an old draw look
 * young (the wall clock when it is set back, the monotonic one after a sleep it did not count), and an age must
 * never read younger than it is. Never negative.
 */
export function elapsedS(seen: Seen, now: Seen): number {
  const wall = now.wallMs - seen.wallMs;
  const mono = now.monoMs - seen.monoMs;
  const ms = Math.max(Number.isFinite(wall) ? wall : 0, Number.isFinite(mono) ? mono : 0, 0);
  return Math.floor(ms / 1000);
}

/** A source whose "off" may no longer hold: late, stopped, or of an age not known (rule 7: never current on a guess). */
export const isStale = (f: Freshness): boolean => f.state !== "fresh";

/** Why a stale source is stale, in words: late, or of an age that is not known. Never "late" for an age not measured. */
export function staleReason(f: Freshness, what = "snapshot"): string {
  return f.state === "unknown" ? `the ${what}'s age is not known` : `the ${what} is late`;
}

/** The tail added to an answer from a stale source: "but late", or "but age not known". */
export function butStale(f: Freshness): string {
  return f.state === "unknown" ? "but age not known" : "but late";
}

export function describeAge(ageS: number | null): string {
  if (ageS === null) return "not sent";
  if (!Number.isFinite(ageS) || ageS < 0) return "age not known";
  const s = Math.floor(ageS);
  if (s < 2) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min ago` : `${Math.floor(h / 24)} days ago`;
}

/**
 * An engine's heartbeat as the desk states it: good only while it is within execution's limit and the snapshot that
 * carries it is not late. `note` says which of the two failed.
 */
export function heartbeatView(ageS: number, maxS: number, snapshotLate: boolean, snapshotAgeUnknown = false): { ok: boolean; note: string | null } {
  if (snapshotLate) return { ok: false, note: snapshotAgeUnknown ? "snapshot age not known" : "snapshot late" };
  if (!Number.isFinite(ageS) || ageS < 0) return { ok: false, note: "age not known" };
  if (ageS > maxS) return { ok: false, note: `over ${maxS} s` };
  return { ok: true, note: null };
}

/** "1 h 05 min", "12 min", "40 s". */
export function duration(s: number | null): string {
  if (s === null) return "—";
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/**
 * A mark older than this, against the clock now, is not a current price. Its own limit: a quote a few seconds old when
 * execution sent it is up to one snapshot cycle older by the time the next one arrives, so a limit tied to the
 * snapshot's would dim a healthy price half of every minute. The mark's real age is always printed beside it.
 */
export const MARK_OLD_AFTER_S = 90;

export type MarkAge = "current" | "old" | "undated";

/**
 * Whether a position's mark, and the open P&L and R worked out from it, may be shown as current figures. Not when the
 * snapshot that carries the mark is late, not when the quote behind it is older than the limit, and not when the
 * snapshot gives the mark no time at all ("undated"): those are drawn dimmed and labelled as an old mark.
 */
export function markAge(m: { markAgeS: number | null; snapshotLate: boolean; limitS?: number }): MarkAge {
  if (m.markAgeS === null || !Number.isFinite(m.markAgeS) || m.markAgeS < 0) return "undated";
  return m.snapshotLate || m.markAgeS > (m.limitS ?? MARK_OLD_AFTER_S) ? "old" : "current";
}

/** How far ahead of the console's clock a time from the desk may be and still count as "now" (clocks on one host). */
export const CLOCK_SLACK_S = 5;

/**
 * The age of a mark from the time the snapshot gives it. Null ("undated") when there is no time, when it cannot be
 * read, or when it lies further in the future than the slack: a time that has not happened yet says nothing about how
 * old the quote is, so it is never read as a mark of this moment.
 */
export function markAgeAt(markAt: string | null | undefined, nowMs: number): number | null {
  const at = typeof markAt === "string" ? Date.parse(markAt) : NaN;
  if (!Number.isFinite(at)) return null;
  const age = (nowMs - at) / 1000;
  if (age < -CLOCK_SLACK_S) return null;
  return Math.max(0, Math.round(age));
}
