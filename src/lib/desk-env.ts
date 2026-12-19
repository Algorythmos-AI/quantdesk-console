import type { Env } from "./schemas";
import type { SnapshotRow } from "./types";

// D-032: which environment the desk's account is in, from the snapshots alone (snapshot@2's `env`), never from a
// setting of the console. Shown in the strip at the top of every page and in the arm dialog; nowhere else.

export interface EnvView {
  env: Env;
  /** The snapshot that names it is late (the api flags it stale): shown beside the word, and arming is not offered. */
  late: boolean;
}

export const ENV_UNKNOWN: EnvView = { env: "unknown", late: false };

/**
 * Each account's environment from that account's latest snapshot row: the youngest over the engines' rows. An older
 * row (an engine no longer snapshotted, an @1 row from before execution sent @2) does not outvote it.
 */
export function envByAccount(rows: readonly Pick<SnapshotRow, "account_ref" | "age_s" | "stale" | "env">[]): Record<string, EnvView> {
  const latest: Record<string, Pick<SnapshotRow, "age_s" | "stale" | "env">> = {};
  for (const r of rows) {
    const held = latest[r.account_ref];
    if (held === undefined || r.age_s < held.age_s) latest[r.account_ref] = r;
  }
  const out: Record<string, EnvView> = {};
  for (const [a, r] of Object.entries(latest)) out[a] = r.env === "unknown" ? ENV_UNKNOWN : { env: r.env, late: r.stale };
  return out;
}

/**
 * The desk's environment for the strip: that of the account(s) the control state names (`accounts`; every account
 * with a snapshot when the control state could not be read). Rows of an account the control state no longer names
 * (the one before a move from live to paper) are left out. No snapshot of a named account, or named accounts in
 * different environments, is unknown (the api holds one account at a time, D-032 Q11). Late when one is.
 */
export function deskEnv(byAccount: Record<string, EnvView>, accounts: readonly string[] | null = null): EnvView {
  const names = accounts ?? Object.keys(byAccount);
  if (names.length === 0) return ENV_UNKNOWN;
  const views = names.map((a) => byAccount[a] ?? ENV_UNKNOWN);
  const first = views[0]!;
  if (first.env === "unknown" || views.some((v) => v.env !== first.env)) return ENV_UNKNOWN;
  return { env: first.env, late: views.some((v) => v.late) };
}
