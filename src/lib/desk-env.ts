import type { Env } from "./env";
import type { SnapshotRow } from "./types";

// D-032: which environment the desk's account is in, from the snapshots alone (snapshot@2's `env`), never from a
// setting of the console. Shown in the strip at the top of every page and in the arm dialog; nowhere else.

export interface EnvView {
  env: Env;
  /** The snapshot that names it is late (the api flags it stale): shown beside the word, and arming is not offered. */
  late: boolean;
}

export const ENV_UNKNOWN: EnvView = { env: "unknown", late: false };

type EnvRow = Pick<SnapshotRow, "account_ref" | "age_s" | "stale" | "env">;

/**
 * Each account's environment from its current snapshot rows (one per engine): when they all name one environment it
 * is that one; when two current rows of the account disagree (paper beside live, or beside an @1 row) it is unknown.
 * A late row does not outvote a current one. With no current row, the youngest late row names it, marked late.
 */
export function envByAccount(rows: readonly EnvRow[]): Record<string, EnvView> {
  const by: Record<string, EnvRow[]> = {};
  for (const r of rows) (by[r.account_ref] ??= []).push(r);
  const out: Record<string, EnvView> = {};
  for (const [a, rs] of Object.entries(by)) {
    const current = rs.filter((r) => !r.stale);
    if (current.length > 0) {
      const envs = new Set(current.map((r) => r.env));
      const env = envs.size === 1 ? current[0]!.env : "unknown";
      out[a] = env === "unknown" ? ENV_UNKNOWN : { env, late: false };
    } else {
      const youngest = rs.reduce((x, r) => (r.age_s < x.age_s ? r : x));
      out[a] = youngest.env === "unknown" ? ENV_UNKNOWN : { env: youngest.env, late: true };
    }
  }
  return out;
}

/** What the environment reads as, and whether arming may be offered on it. */
export interface EnvGate extends EnvView {
  /** Only a current PAPER or LIVE: never unknown, never late. */
  armable: boolean;
}

/**
 * The one decision the strip's badge and the arm form both draw from, so the two never disagree: `notCurrent` is the
 * draw that brought the view being older than the console's limit (the badge's own timer; the arm form's late lists).
 * Late when the snapshot is late or the draw no longer current; unknown stays unknown whatever its age.
 */
export function envGate(view: EnvView | null, notCurrent: boolean): EnvGate {
  const env = view?.env ?? "unknown";
  const late = env !== "unknown" && (view!.late || notCurrent);
  return { env, late, armable: env !== "unknown" && !late };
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
