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

/** True when the last ask got no answer. */
export const consoleUnreachable = (): boolean => unreachable;
/** When a navigation was last turned down; 0 when none since the console last answered. */
export const stayedSince = (): number => (stays > 0 ? stayedAt : 0);

/** What the last ask found. An answer takes away the "staying" line. */
export function setReachable(ok: boolean): void {
  const was = unreachable;
  unreachable = !ok;
  const hadStay = stays > 0;
  if (ok) stays = 0;
  if (was !== unreachable || (ok && hadStay)) tell();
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
 * console answers. False when the browser has no network, when nothing comes within PROBE_TIMEOUT_MS, or when the
 * answer is not the console's "ok". It never throws. What it finds is recorded (`setReachable`).
 */
export async function askConsole(): Promise<boolean> {
  let ok = false;
  if (!browserOffline()) {
    try {
      const res = await fetch("/api/livez", { cache: "no-store", credentials: "same-origin", headers: { accept: "application/json" }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      ok = res.ok && ((await res.json().catch(() => null)) as { status?: unknown } | null)?.status === "ok";
    } catch {
      ok = false;
    }
  }
  setReachable(ok);
  return ok;
}

/**
 * Runs `draw` (something that asks the router for a draw: a refresh, a navigation) only once the console has
 * answered; otherwise the page stays where it is and says so. Never throws.
 */
export function drawIfReachable(draw: () => void): void {
  void askConsole().then((ok) => (ok ? draw() : stayHere()));
}
