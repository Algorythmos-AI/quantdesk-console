import type { ApiResult } from "./api";
import { sessionOf, type Night } from "./morning";
import { realisedOn, type RealisedSpan } from "./realised";
import type { TradesView } from "./types";

/**
 * The dollars of the session the page reports, and of its week up to that day, on closed trades. A part of a sum is
 * never given as the whole: one closed trade without a price, or one row that cannot be read, and it is not known.
 */
export type NightMoney =
  | { kind: "known"; day: string; session: RealisedSpan; week: RealisedSpan; open: number }
  /** `night`: which session it is could not be read. `unread`: the trades were not. `incomplete`: they were, and not whole. */
  | { kind: "not_known"; why: "night" | "unread" | "incomplete" };

export function nightMoney(trades: ApiResult<TradesView>, night: Night): NightMoney {
  const day = sessionOf(night);
  if (day === null) return { kind: "not_known", why: "night" };
  if (!trades.ok) return { kind: "not_known", why: "unread" };
  const t = trades.data;
  const unreadable = t.trades.some((x) => !Number.isFinite(Date.parse(x.closedAt)) || !Number.isFinite(x.realisedUsd));
  if (t.unpriced > 0 || t.skipped > 0 || unreadable) return { kind: "not_known", why: "incomplete" };
  const { today: session, week } = realisedOn(t.trades, day);
  return { kind: "known", day, session, week, open: t.open };
}
