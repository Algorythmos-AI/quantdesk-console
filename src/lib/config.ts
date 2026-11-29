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
