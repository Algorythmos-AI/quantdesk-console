// D-032: the account's environment and its words. This file imports nothing, so a client component can use it
// without pulling ajv and the contracts (schemas.ts) into the browser.

/** The account's environment as a snapshot names it (D-032); "unknown" when it names none or a word that is not one. */
export type Env = "live" | "paper" | "unknown";

/**
 * The environment a snapshot (or the api's row of one) names: exactly `live` or `paper`, its top-level `env`. A
 * snapshot@1, one with no env, another word, another case or not an object is "unknown", never live (rule 7).
 */
export function snapshotEnv(v: unknown): Env {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "unknown";
  const env = (v as { env?: unknown }).env;
  return env === "live" || env === "paper" ? env : "unknown";
}

/**
 * The environment in words, as the banner and the arm dialog say it: `PAPER`, `LIVE` or "Environment unknown". A late
 * snapshot says so beside its word; an unknown one is unknown whatever its age.
 */
export function envWords(env: Env, late: boolean): string {
  if (env === "unknown") return "Environment unknown";
  const word = env === "paper" ? "PAPER" : "LIVE";
  return late ? `${word}, late` : word;
}
