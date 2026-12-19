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
 * Each account's environment from that account's latest snapshot row (the youngest over the engines' rows). An
 * account whose rows name two environments is unknown: the console never picks one.
 */
export function envByAccount(rows: readonly Pick<SnapshotRow, "account_ref" | "age_s" | "stale" | "env">[]): Record<string, EnvView> {
  const latest: Record<string, Pick<SnapshotRow, "age_s" | "stale" | "env">> = {};
  const envs: Record<string, Set<Env>> = {};
  for (const r of rows) {
    (envs[r.account_ref] ??= new Set()).add(r.env);
    const held = latest[r.account_ref];
    if (held === undefined || r.age_s < held.age_s) latest[r.account_ref] = r;
  }
  const out: Record<string, EnvView> = {};
  for (const [a, r] of Object.entries(latest)) {
    out[a] = envs[a]!.size === 1 ? { env: r.env, late: r.env !== "unknown" && r.stale } : ENV_UNKNOWN;
  }
  return out;
}

/**
 * The desk's environment for the strip: its account's. No snapshot at all, or accounts that name different
 * environments, is unknown (the api holds one account at a time, D-032 Q11). Late when the account's snapshot is.
 */
export function deskEnv(byAccount: Record<string, EnvView>): EnvView {
  const views = Object.values(byAccount);
  if (views.length === 0) return ENV_UNKNOWN;
  const first = views[0]!;
  if (views.some((v) => v.env !== first.env)) return ENV_UNKNOWN;
  return first.env === "unknown" ? ENV_UNKNOWN : { env: first.env, late: views.some((v) => v.late) };
}
