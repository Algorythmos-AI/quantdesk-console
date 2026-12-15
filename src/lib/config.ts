import "server-only";

/** Where the api is and where the key file is. Paths and URLs only: no secret value is ever read from the environment. */
export const SECRET_CONSOLE_KEY = "qd_console_key";
export const DEFAULT_SECRETS_DIR = "/run/secrets";
export const DEFAULT_KEY_ID = "console";
export const READ_TIMEOUT_MS = 5000;

export interface ConsoleConfig {
  apiUrl: string;
  secretsDir: string;
  keyId: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ConsoleConfig {
  return {
    apiUrl: (env.QD_API_URL ?? "").replace(/\/+$/, ""),
    secretsDir: env.QD_SECRETS_DIR || DEFAULT_SECRETS_DIR,
    keyId: env.QD_CONSOLE_KEY_ID || DEFAULT_KEY_ID,
  };
}

/** How long one good calendar answer serves every draw (reads.ts): the session hours are set days ahead. */
export const DEFAULT_CALENDAR_KEEP_S = 60;

/**
 * Milliseconds a good calendar answer is kept: `QD_CALENDAR_KEEP_S` seconds (0 to 3600), else 60 s. 0 reads it on every
 * draw: the browser tests, whose mock api changes its answers from one test to the next.
 */
export function calendarKeepMs(env: Record<string, string | undefined> = process.env): number {
  const v = env.QD_CALENDAR_KEEP_S;
  const n = v === undefined || v.trim() === "" ? NaN : Number(v);
  return (Number.isFinite(n) && n >= 0 && n <= 3600 ? n : DEFAULT_CALENDAR_KEEP_S) * 1000;
}
