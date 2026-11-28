// Ported from trading-lab-research@96b66c09 dashboard/src/lib/gap-hunter-now.ts (freshnessOf, Source.lateAfterMin); changes: seconds not minutes, judged from the api's own age_s and stale flag, no market-window or weekday assumption (the desk has no calendar source in the api, and a guessed one is not allowed), so a quiet feed is never "asleep".
//
// How old a feed is, judged against its own rhythm. The api says how old a snapshot is (`age_s`) and whether it has
// passed its own limit (`stale`); the console adds the feed's cadence: late after one rhythm, stopped after three.
export type FreshState = "fresh" | "late" | "stopped" | "unknown";

export interface Freshness {
  state: FreshState;
  ageS: number | null;
}

/** A snapshot arrives about every 10 s while an engine runs; the api calls it stale after 30 s. */
export const SNAPSHOT_LATE_AFTER_S = 30;

export function freshnessOf(src: { ageS: number | null; stale?: boolean | null; lateAfterS?: number }): Freshness {
  const late = src.lateAfterS ?? SNAPSHOT_LATE_AFTER_S;
  const age = src.ageS;
  if (age === null || !Number.isFinite(age) || age < 0) return { state: "unknown", ageS: null };
  if (age > late * 3) return { state: "stopped", ageS: age };
  if (src.stale === true || age > late) return { state: "late", ageS: age };
  return { state: "fresh", ageS: age };
}

/** A source whose "off" may no longer hold. */
export const isStale = (f: Freshness): boolean => f.state === "late" || f.state === "stopped";

export function describeAge(ageS: number | null): string {
  if (ageS === null) return "not sent";
  const s = Math.floor(ageS);
  if (s < 2) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min ago` : `${Math.floor(h / 24)} days ago`;
}
