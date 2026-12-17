import type { Freshness } from "./freshness";
import { rowsFreshness, type AccountRows } from "./snapshot-rows";
import type { SnapshotRow } from "./types";

/** What the Risk page counts against the armed account's limits: one entry per engine, with all its account rows. */
export interface RoomInput {
  snaps: AccountRows[];
  /** The account armed now, or null when none is: then every row is counted. */
  armed: string | null;
}

export interface Room {
  openPositions: number;
  usedGross: number;
  /** Every engine has a row for the armed account and none was skipped: only then are the totals shown. */
  allKnown: boolean;
  /** The account-wide figures (gross, the broker's position count) from the armed account's newest row that carries them. */
  acct: SnapshotRow["account"] | undefined;
  /**
   * How fresh the figures are: the oldest of the armed account's rows they are counted from, and late when any is late
   * (rule 7: a room left from a late snapshot is not the room left now). Null when no row is counted.
   */
  fresh: Freshness | null;
}

/** The room left under the armed account's limits, from every engine's rows for that account. */
export function roomOf({ snaps, armed }: RoomInput): Room {
  const rows = snaps.flatMap((x) => x.rows);
  // The limits are the armed account's: its rows are counted against them, on every engine, not only the first row.
  const armedRows = rows.filter((x) => armed === null || x.account_ref === armed);
  const openPositions = armedRows.reduce((a, x) => a + x.state.positions.length, 0);
  const usedGross = armedRows.reduce((a, x) => a + x.state.used_usd, 0);
  // A total is shown only when every engine has a row for the armed account itself and no row was skipped: a row of
  // another account does not stand in for it, and one left out would read as more room than there is.
  const allKnown = snaps.length > 0 && snaps.every((x) => x.skipped === 0 && x.rows.some((r) => armed === null || r.account_ref === armed));
  // Gross and the broker's position count are account-wide: the armed account's newest row that carries them speaks for it.
  const acct = armedRows
    .slice()
    .sort((a, b) => a.age_s - b.age_s)
    .map((s) => s.account)
    .find((a) => a.grossUsd !== null || a.brokerPositionCount !== null);
  return { openPositions, usedGross, allKnown, acct, fresh: armedRows.length > 0 ? rowsFreshness(armedRows) : null };
}
