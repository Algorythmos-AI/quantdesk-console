import { duration } from "./freshness";
import { nyDate } from "./ny";
import type { Calendar } from "./types";

// The market phase in the strip at the top of every page, from the session calendar (core's calendar@1, read through
// the api). Times are worked out by the console when it draws the page, as seconds from that moment, and the browser
// only counts on from there: the browser's clock is never compared with the exchange's. A calendar that could not be
// read, a day it does not cover, or a session time it cannot read is "Market hours not known", never a guess.

export type Phase = "open" | "closed";

export interface MarketStep {
  /** Seconds from the draw at which the phase changes. */
  inS: number;
  to: Phase;
  /** The step is the close of a half day, or the open of one. */
  half: boolean;
}

/** The phase at the draw and every change after it that the calendar covers. */
export interface MarketPlan {
  phase: Phase;
  half: boolean;
  steps: MarketStep[];
  /** Seconds from the draw to the end of the last day the calendar covers: past it, the phase is not known. */
  coveredS: number;
}

const DAY_MS = 86_400_000;

/**
 * The plan from a calendar read at `nowMs` (the console's clock). Null when there is no calendar, when today is not in
 * it, or when a session in it cannot be read.
 */
export function marketPlan(cal: Calendar | null, nowMs: number): MarketPlan | null {
  if (!cal) return null;
  const days = [...cal.days].sort((a, b) => a.date.localeCompare(b.date));
  const today = nyDate(nowMs);
  const first = days.findIndex((d) => d.date === today);
  if (first < 0) return null;
  const sessions: { open: number; close: number; half: boolean }[] = [];
  let covered = Date.parse(`${today}T00:00:00Z`);
  for (let i = first; i < days.length; i++) {
    const d = days[i]!;
    // The days must follow each other with no gap: a missing day is one the calendar does not cover.
    if (i > first && Date.parse(`${d.date}T00:00:00Z`) - Date.parse(`${days[i - 1]!.date}T00:00:00Z`) !== DAY_MS) break;
    if (d.open === null && d.close === null) {
      covered = Date.parse(`${d.date}T00:00:00Z`) + DAY_MS;
      continue;
    }
    const open = d.open === null ? NaN : Date.parse(d.open);
    const close = d.close === null ? NaN : Date.parse(d.close);
    if (!Number.isFinite(open) || !Number.isFinite(close) || close <= open) {
      if (i === first) return null;
      break;
    }
    sessions.push({ open, close, half: d.half_day });
    covered = Date.parse(`${d.date}T00:00:00Z`) + DAY_MS;
  }
  // A New York day ends at 05:00 UTC the next morning at the latest: the cover is counted to the earlier, safe edge
  // (midnight UTC that day), so the end of a day's cover is never past what the calendar says.
  const cur = sessions.find((s) => nowMs >= s.open && nowMs < s.close);
  const steps: MarketStep[] = [];
  for (const s of sessions) {
    if (s.open > nowMs) steps.push({ inS: Math.ceil((s.open - nowMs) / 1000), to: "open", half: s.half });
    if (s.close > nowMs) steps.push({ inS: Math.ceil((s.close - nowMs) / 1000), to: "closed", half: s.half });
  }
  return { phase: cur ? "open" : "closed", half: cur?.half ?? false, steps, coveredS: Math.floor((covered - nowMs) / 1000) };
}

export interface MarketView {
  state: Phase | "unknown";
  word: string;
  /** The next change, counted down: "closes in 5 h 13 min"; null when it is not known. */
  next: string | null;
}

const UNKNOWN: MarketView = { state: "unknown", word: "Market hours not known", next: null };

/** Longer waits in days and hours; the minute only matters within the day. */
function until(s: number): string {
  if (s < 86_400) return duration(s);
  const h = Math.floor(s / 3600);
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** The phase `sinceS` seconds after the draw the plan came with. */
export function marketView(plan: MarketPlan | null, sinceS: number): MarketView {
  if (plan === null || sinceS >= plan.coveredS) return UNKNOWN;
  let phase = plan.phase;
  let half = plan.half;
  for (const s of plan.steps) {
    if (s.inS > sinceS) break;
    phase = s.to;
    half = s.half;
  }
  const next = plan.steps.find((s) => s.inS > sinceS);
  const word = phase === "open" ? (half ? "Market open, half day" : "Market open") : "Market closed";
  // A change past the calendar's cover is not said: only what the calendar holds.
  const nextWords = next ? `${next.to === "open" ? "opens" : "closes"} in ${until(next.inS - sinceS)}` : null;
  return { state: phase, word, next: nextWords };
}
