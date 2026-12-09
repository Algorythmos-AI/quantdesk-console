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

/**
 * The longest the page waits for the console's health route. A phone on a weak link can take several seconds for a
 * round trip that answers in the end; past this the ask is a miss.
 */
export const PROBE_TIMEOUT_MS = 8000;
/** How many misses in a row before the page says the console cannot be reached. One miss only skips that draw. */
export const MISSES_TO_SAY = 2;
/** How long a beat of an open stream counts as the console answering, whatever the asks find. */
export const BEAT_COUNTS_FOR_MS = 30_000;

let unreachable = false;
/** The console's sign-in (Cloudflare Access) answered for it: the session has expired. */
let signedOut = false;
/** A full load of the page the owner asked for (the sign-in button): the navigation guard lets it through once. */
let allowed = false;
/** How many times a navigation was turned down because the console did not answer: the "staying" line shows while it is over 0. */
let stays = 0;
let stayedAt = 0;
/** Misses in a row since the last answer. */
let misses = 0;
/** Asks are numbered as they start: an answer older than the last one taken is not taken. */
let started = 0;
let taken = 0;
/** The number of the last ask started when the last miss was counted: a miss of an ask started before it is the same miss. */
let missFrom = 0;
/** Whether the live stream is open, and when it last said a word (client/live-link.tsx). */
let streamOpen = false;
let beatAt = 0;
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

/** True when the page says the console is not answering, signed out included: nothing is drawn then. */
export const consoleUnreachable = (): boolean => unreachable;
/** True when the last answer came from the sign-in in front of the console, not from the console. */
export const consoleSignedOut = (): boolean => signedOut;
/** When a navigation was last turned down; 0 when none since the console last answered. */
export const stayedSince = (): number => (stays > 0 ? stayedAt : 0);

/** The live stream said a word (an event or a beat): it is open, and the console behind it answers. */
export function streamBeat(): void {
  streamOpen = true;
  beatAt = Date.now();
}
/** The live stream was closed, or failed: its last beat counts for nothing from now on. */
export function streamClosed(): void {
  streamOpen = false;
}
const streamAnswers = (): boolean => streamOpen && Date.now() - beatAt < BEAT_COUNTS_FOR_MS;

export type Reach = "ok" | "unreachable" | "signed_out";

/** What the page says from now on. An answer takes away the "staying" line. */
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
 * What one ask found, taken into what the page says. The console's answer, or the sign-in's, is said at once. A miss
 * (no answer, an error page) is said only when it is the second in a row (an ask started while the one before it was
 * still out is the same miss, not a second one), and not at all while an open stream has beaten within
 * BEAT_COUNTS_FOR_MS: the console is answering it. No network, by the browser's own word, is said at once.
 */
function take(found: Reach, offline: boolean, num: number): void {
  if (found !== "unreachable") {
    misses = 0;
    setReachable(found);
    return;
  }
  if (offline) {
    misses = MISSES_TO_SAY;
    setReachable("unreachable");
    return;
  }
  if (streamAnswers()) {
    misses = 0;
    return;
  }
  if (num <= missFrom) return;
  missFrom = started;
  misses += 1;
  if (misses >= MISSES_TO_SAY) setReachable("unreachable");
}

type Headerish = { get(name: string): string | null; forEach?(fn: (value: string, key: string) => void): void };

/** Access's own mark on an answer: one of its `cf-access-*` headers, or its sign-in host in Location. */
function accessMarked(headers: Headerish | undefined): boolean {
  if (headers === undefined) return false;
  let marked = false;
  headers.forEach?.((_v, k) => {
    if (k.toLowerCase().startsWith("cf-access-")) marked = true;
  });
  const to = headers.get("location");
  if (to) {
    try {
      const host = new URL(to).hostname.toLowerCase();
      if (host.endsWith(".cloudflareaccess.com")) marked = true;
    } catch {
      // Not a URL: no mark.
    }
  }
  return marked;
}

/**
 * What an answer of the health route says. The console's own answer is JSON `{"status":"ok"}`. Cloudflare Access in
 * front of the console answers a request whose session has expired with a redirect to its sign-in (the ask does not
 * follow it, so it is seen as a redirect): that is signed out, and the console itself may be fine. So is an answer that
 * came from another origin. A 401 or 403 is signed out only with Access's own mark on it (`accessMarked`); without it, it
 * is something else in the way (a WAF block). Every 5xx, HTML or not, is the edge saying the console behind it does not
 * answer (502, 521, 524, 530 ...). The type of the body is looked at only after all that: an HTML page with a 200 at the
 * console's address is not the console's answer, and not known to be the sign-in either. Anything but the console's
 * "ok" is no answer.
 */
export async function readHealth(res: { type?: string; status: number; ok: boolean; redirected?: boolean; url?: string; headers?: Headerish; json(): Promise<unknown> }, origin?: string): Promise<Reach> {
  if (res.type === "opaqueredirect" || res.redirected === true || (res.status >= 300 && res.status < 400)) return "signed_out";
  if (origin !== undefined && res.url && res.url !== "" && new URL(res.url).origin !== origin) return "signed_out";
  if (res.status >= 500) return "unreachable";
  if (res.status === 401 || res.status === 403) return accessMarked(res.headers) ? "signed_out" : "unreachable";
  if (!res.ok) return "unreachable";
  if (!(res.headers?.get("content-type") ?? "application/json").includes("json")) return "unreachable";
  const body = (await res.json().catch(() => null)) as { status?: unknown } | null;
  return body?.status === "ok" ? "ok" : "unreachable";
}

/**
 * One ask of the console's own health route (lib's `/api/livez`: it never reads the key or calls the api), and what
 * this ask alone found: "ok" only for the console's own answer within PROBE_TIMEOUT_MS. It never throws. What it found
 * is taken into what the page says (`take`), unless an ask started after it has been answered already.
 */
export async function probeConsole(): Promise<Reach> {
  started += 1;
  const num = started;
  const offline = browserOffline();
  let found: Reach = "unreachable";
  if (!offline) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PROBE_TIMEOUT_MS);
    try {
      // A redirect is not followed: it is how the sign-in in front of the console answers once the session expired.
      const res = await fetch("/api/livez", { cache: "no-store", credentials: "same-origin", redirect: "manual", headers: { accept: "application/json" }, signal: ctl.signal });
      found = await readHealth(res, typeof window === "undefined" ? undefined : window.location.origin);
    } catch {
      found = "unreachable";
    } finally {
      clearTimeout(timer);
    }
  }
  if (num > taken) {
    taken = num;
    take(found, offline, num);
  }
  return found;
}

/**
 * Whether this very ask was answered by the console: what gates every draw. A draw that cannot reach the console is
 * the browser's error page, so a miss never lets one go, even while a recent beat keeps the page from saying the
 * console cannot be reached.
 */
export async function askConsole(): Promise<boolean> {
  return (await probeConsole()) === "ok";
}

/**
 * The owner asked to load the page anew to sign in again: a full reload, let through the navigation guard. It asks
 * first: when nothing answers (no network, an edge error page), a reload would be the browser's error page with the kill
 * buttons gone, so the page stays. True when it reloaded.
 */
export async function reloadToSignIn(): Promise<boolean> {
  if ((await probeConsole()) === "unreachable") return false;
  allowed = true;
  window.location.reload();
  return true;
}

/** Whether a full load was asked for by the owner; true once, for the navigation guard. */
export function takeAllowedLoad(): boolean {
  const was = allowed;
  allowed = false;
  return was;
}

/** A navigation was turned down: the page stays, and says so. Whether the console is said not to answer is the asks' (`take`). */
export function stayHere(): void {
  stays += 1;
  stayedAt = Date.now();
  tell();
}

/**
 * Runs `draw` (something that asks the router for a draw: a refresh, a navigation) only once the console has
 * answered; otherwise the page stays where it is and says so. Never throws.
 */
export function drawIfReachable(draw: () => void): void {
  void askConsole().then((ok) => (ok ? draw() : stayHere()));
}
