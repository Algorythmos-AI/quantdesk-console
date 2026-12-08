import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, READ_TIMEOUT_MS, SECRET_CONSOLE_KEY, type ConsoleConfig } from "./config";
import { signedGetHeaders } from "./sign";

/**
 * The one door to quantdesk-api. Every read the console makes goes through `apiGet`: a GET signed with the console's
 * machine key (core's headers, the request line `GET /path?query` signed byte for byte as sent).
 *
 * It never throws. A failure is a value with a fixed reason, and every page draws a failed read as unknown, never as
 * "ok" and never as "nothing there".
 */
export type ApiFailure = "no_key" | "no_url" | "auth" | "scope" | "not_found" | "invalid" | "unavailable";
export type ApiResult<T> = { ok: true; data: T; status: number } | { ok: false; reason: ApiFailure; status: number | null; code: string | null };

export type Query = Record<string, string | number | undefined>;

/** `?a=1&b=2` in key order, values percent-encoded; empty when there is nothing. Built once: these exact bytes are signed and sent. */
export function queryString(q: Query | undefined): string {
  const parts = Object.entries(q ?? {})
    .filter((e): e is [string, string | number] => e[1] !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export function readKey(cfg: ConsoleConfig): string | null {
  try {
    const v = readFileSync(join(cfg.secretsDir, SECRET_CONSOLE_KEY), "utf8").trim();
    return v.length > 0 ? v : null;
  } catch {
    return null;
  }
}

function fail(reason: ApiFailure, status: number | null, code: string | null = null): ApiResult<never> {
  return { ok: false, reason, status, code };
}

function log(event: string, fields: Record<string, string | number | null>): void {
  // One JSON line per event, no secret, no query, no body.
  process.stdout.write(`${JSON.stringify({ level: "warn", event, ...fields })}\n`);
}

export async function apiGet(
  path: string,
  query?: Query,
  opts: { cfg?: ConsoleConfig; now?: () => number; fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ApiResult<unknown>> {
  const cfg = opts.cfg ?? loadConfig();
  if (!/^https?:\/\/[^/]+$/.test(cfg.apiUrl)) return fail("no_url", null);
  const key = readKey(cfg);
  if (key === null) {
    log("api_read_failed", { path, reason: "no_key" });
    return fail("no_key", null);
  }
  const target = `${path}${queryString(query)}`;
  const ts = Math.floor((opts.now?.() ?? Date.now()) / 1000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(`${cfg.apiUrl}${target}`, {
      method: "GET",
      headers: { ...signedGetHeaders(target, cfg.keyId, key, ts), accept: "application/json" },
      redirect: "manual",
      cache: "no-store",
      // Given up on when its time is up, and at once when whoever asked for it has gone away (`opts.signal`).
      signal: opts.signal ? AbortSignal.any([AbortSignal.timeout(READ_TIMEOUT_MS), opts.signal]) : AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (res.status >= 200 && res.status < 300) {
      return body === null ? fail("invalid", res.status) : { ok: true, data: body, status: res.status };
    }
    const code = body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string" ? (body as { error: string }).error : null;
    const reason: ApiFailure = res.status === 401 ? "auth" : res.status === 403 ? "scope" : res.status === 404 ? "not_found" : "unavailable";
    log("api_read_failed", { path, reason, status: res.status, code });
    return fail(reason, res.status, code);
  } catch (e) {
    // A read its asker walked away from is not a failure of the api's: it is not logged as one.
    if (!opts.signal?.aborted) log("api_read_failed", { path, reason: "unavailable", error: e instanceof Error ? e.name : "unknown" });
    return fail("unavailable", null);
  }
}

/**
 * An open signed GET for a stream (`/sse`): the raw response, or null when it cannot be made. The caller owns the body.
 *
 * The api must begin its answer within `firstByteMs` (a read's own limit, by default): one that takes the connection
 * and says nothing is given up on, and the caller hears "cannot be made" as for one that refuses. Once the answer has
 * begun the stream stays open for as long as the caller's own `signal` lets it.
 */
export async function apiOpen(path: string, extra: Record<string, string>, signal: AbortSignal, opts: { cfg?: ConsoleConfig; firstByteMs?: number } = {}): Promise<Response | null> {
  const cfg = opts.cfg ?? loadConfig();
  const key = readKey(cfg);
  if (key === null || !/^https?:\/\/[^/]+$/.test(cfg.apiUrl)) return null;
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), opts.firstByteMs ?? READ_TIMEOUT_MS);
  try {
    return await fetch(`${cfg.apiUrl}${path}`, {
      method: "GET",
      headers: { ...signedGetHeaders(path, cfg.keyId, key, Math.floor(Date.now() / 1000)), accept: "text/event-stream", ...extra },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.any([signal, giveUp.signal]),
    });
  } catch (e) {
    if (giveUp.signal.aborted) log("api_read_failed", { path, reason: "unavailable", error: e instanceof Error ? e.name : "unknown" });
    return null;
  } finally {
    clearTimeout(timer);
  }
}
