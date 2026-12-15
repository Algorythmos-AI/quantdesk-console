import type { ApiResult } from "./api";
import { freshnessOf, type Freshness } from "./freshness";
import { label } from "./safety";
import type { Counted, SnapshotRow } from "./types";

/**
 * An engine's snapshot is one row per account. Every reader takes them all, never only the first: a position, a kill
 * or a latch on a second account is said too. `skipped` counts the rows that could not be read; each reader says them
 * as "Not known", never leaves them out. A failed read has no rows and nothing skipped: the reader says it failed.
 */
export interface AccountRows {
  rows: SnapshotRow[];
  skipped: number;
}

export function accountRows(r: ApiResult<Counted<SnapshotRow>> | undefined): AccountRows {
  return r && r.ok ? { rows: r.data.rows, skipped: r.data.skipped } : { rows: [], skipped: 0 };
}

/** The name of one account's line of an engine: the engine alone when it has one row, "Gap Hunter · live-second" with more. */
export function accountLine(engine: string, row: SnapshotRow, rows: readonly SnapshotRow[]): string {
  return rows.length > 1 ? `${label(engine)} · ${row.account_ref}` : label(engine);
}

/**
 * How fresh an engine's snapshot is, over all its account rows: the oldest row's age, and late when any row is late.
 * No row: unknown. A figure drawn from several rows is never newer than the oldest of them.
 */
export function rowsFreshness(rows: readonly SnapshotRow[]): Freshness {
  if (rows.length === 0) return freshnessOf({ ageS: null });
  return freshnessOf({ ageS: Math.max(...rows.map((x) => x.age_s)), stale: rows.some((x) => x.stale) });
}
