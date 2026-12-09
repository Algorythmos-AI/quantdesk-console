"use client";

import { browserOffline } from "@/lib/control-form";

// Whether the console answers this page, as the page last found out, and the one way it asks.
//
// The browser's "online" says nothing about the console (a captive network, a dropped tunnel), and a draw that
// cannot reach the console is never shown as an error of the page: the router gives up on it by loading the page
// anew, which is then the browser's own error page, and the kill buttons go with the console. So before anything that
// would ask the router for a draw (the timed refresh, the refresh after a control call, a retry, a tab), the page asks
// the console's own health route first, and draws nothing when it gets no answer. What it found is kept here, for the
// header's live link (live-link.tsx) and for anything that wants to know.

/** The longest the page waits for the console's health route. */
export const PROBE_TIMEOUT_MS = 3000;

let unreachable = false;
/** The console's sign-in (Cloudflare Access) answered for it: the session has expired. */
let signedOut = false;
/** A full load of the page the owner asked for (the sign-in button): the navigation guard lets it through once. */
let allowed = false;
/** How many times a navigation was turned down because the console could not be reached: the "staying" line shows while it is over 0. */
let stays = 0;
let stayedAt = 0;
const listeners = new Set<() => void>();
const tell = () => {
  for (const fn of [...listeners]) fn();
};

export function subscribeReach(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** True when the last ask got no answer from the console, signed out included: nothing is drawn then. */
export const consoleUnreachable = (): boolean => unreachable;
/** True when the last ask was answered by the sign-in in front of the console, not by the console. */
export const consoleSignedOut = (): boolean => signedOut;
/** When a navigation was last turned down; 0 when none since the console last answered. */
export const stayedSince = (): number => (stays > 0 ? stayedAt : 0);

export type Reach = "ok" | "unreachable" | "signed_out";

/** What the last ask found. An answer takes away the "staying" line. */
export function setReachable(found: Reach | boolean): void {
  const r: Reach = found === true ? "ok" : found === false ? "unreachable" : found;
  const was = [unreachable, signedOut];
  unreachable = r !== "ok";
  signedOut = r === "signed_out";
  const hadStay = stays > 0;
  if (r === "ok") stays = 0;
  if (was[0] !== unreachable || was[1] !== signedOut || (r === "ok" && hadStay)) tell();
}

/**
 * What an answer of the health route says. The console's own answer is JSON `{"status":"ok"}`. A redirect (seen as
 * such: the ask does not follow it), a 401 or 403, or an HTML page is the sign-in in front of the console: the session
 * has expired, and the console itself may be fine. Anything else is no answer from the console.
 */
export async function readHealth(res: { type?: string; status: number; ok: boolean; redirected?: boolean; url?: string; headers?: { get(name: string): string | null }; json(): Promise<unknown> }, origin?: string): Promise<Reach> {
  if (res.type === "opaqueredirect" || res.redirected === true || (res.status >= 300 && res.status < 400)) return "signed_out";
  if (res.status === 401 || res.status === 403) return "signed_out";
  if (origin !== undefined && res.url && res.url !== "" && new URL(res.url).origin !== origin) return "signed_out";
  if ((res.headers?.get("content-type") ?? "").includes("text/html")) return "signed_out";
  if (!res.ok) return "unreachable";
  const body = (await res.json().catch(() => null)) as { status?: unknown } | null;
  return body?.status === "ok" ? "ok" : "unreachable";
}

/** The owner asked to load the page anew to sign in again: a full reload, let through the navigation guard. */
export function reloadToSignIn(): void {
  allowed = true;
  window.location.reload();
}

/** Whether a full load was asked for by the owner; true once, for the navigation guard. */
export function takeAllowedLoad(): boolean {
  const was = allowed;
  allowed = false;
  return was;
}

/** A navigation was turned down: the page stays, and says so. */
export function stayHere(): void {
  stays += 1;
  stayedAt = Date.now();
  if (!unreachable) unreachable = true;
  tell();
}

/**
 * Asks the console's own health route (it never reads the key or calls the api: lib's `/api/livez`) whether the
 * console answers. False when the browser has no network, when nothing comes within PROBE_TIMEOUT_MS, when the
 * sign-in answers in its place (`readHealth`), or when the answer is not the console's "ok". It never throws. What it
 * finds is recorded (`setReachable`): no answer, or signed out.
 */
export async function askConsole(): Promise<boolean> {
  let found: Reach = "unreachable";
  if (!browserOffline()) {
    try {
      // A redirect is not followed: it is how the sign-in in front of the console answers once the session expired.
      const res = await fetch("/api/livez", { cache: "no-store", credentials: "same-origin", redirect: "manual", headers: { accept: "application/json" }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      found = await readHealth(res, typeof window === "undefined" ? undefined : window.location.origin);
    } catch {
      found = "unreachable";
    }
  }
  setReachable(found);
  return found === "ok";
}

/**
 * Runs `draw` (something that asks the router for a draw: a refresh, a navigation) only once the console has
 * answered; otherwise the page stays where it is and says so. Never throws.
 */
export function drawIfReachable(draw: () => void): void {
  void askConsole().then((ok) => (ok ? draw() : stayHere()));
}
