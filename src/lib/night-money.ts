import type { ApiResult } from "./api";
import { sessionOf, type Night } from "./morning";
import { nyDate } from "./ny";
import { TRADES_LIMIT } from "./reads";
import { nyWeekStart, realisedOn, type RealisedSpan } from "./realised";
import type { TradesView } from "./types";

/**
 * The dollars of the session the page reports, and of its week up to that day, on closed trades. A part of a sum is
 * never given as the whole: one closed trade without a price, or one row that cannot be read, and it is not known.
 */
export type NightMoney =
  /** `week` is null where the read does not hold all of the week's first day. */
  | { kind: "known"; day: string; session: RealisedSpan; week: RealisedSpan | null; open: number }
  /** `night`: which session it is could not be read. `unread`: the trades were not. `incomplete`: they were, and may not be whole. */
  | { kind: "not_known"; why: "night" | "unread" | "incomplete" };

/** `read`: when the trades were read, and how many days back it asked for. A day is held whole only when the read starts on an earlier one. */
export function nightMoney(trades: ApiResult<TradesView>, night: Night, read: { atMs: number; daysBack: number }): NightMoney {
  const day = sessionOf(night);
  if (day === null) return { kind: "not_known", why: "night" };
  if (!trades.ok) return { kind: "not_known", why: "unread" };
  const t = trades.data;
  const unreadable = t.trades.some((x) => !Number.isFinite(Date.parse(x.closedAt)) || !Number.isFinite(x.realisedUsd));
  const from = nyDate(read.atMs - read.daysBack * 86_400_000);
  if (from >= day || t.trades.length + t.skipped >= TRADES_LIMIT) return { kind: "not_known", why: "incomplete" };
  if (t.unpriced > 0 || t.skipped > 0 || unreadable) return { kind: "not_known", why: "incomplete" };
  const { today: session, week } = realisedOn(t.trades, day);
  return { kind: "known", day, session, week: from < nyWeekStart(day) ? week : null, open: t.open };
}
