// Ported from trading-lab-research@96b66c09 dashboard/src/components/client/use-now.ts (the shared ticker, subscribeEvery); changes: the hooks that read the clock are left out (the console's readers are in currency.ts), every reader is also told at once when the tab becomes visible again, and the timer is not started for an interval whose last reader left during the first tick.
"use client";

/**
 * One timer per interval for the whole page, however many parts read the clock. Every reader of the same interval is
 * told in the same task, so React draws them in one pass.
 *
 * The timer is lined up on the wall clock's boundary (a 1 s clock fires just after each whole second), so a reader
 * whose value is a wall-clock bucket sees it change on the tick, not up to one interval later. It starts with the
 * first reader and stops with the last. The timers are looked up on `globalThis` at each start, so a test's fake timers
 * apply.
 *
 * A browser may run no timer while a tab is hidden or the computer sleeps. When the tab is shown again every reader is
 * told at once, so what it draws is worked out again from the clock before anyone reads it.
 */
interface Ticker {
  listeners: Set<() => void>;
  lead: ReturnType<typeof setTimeout> | null;
  every: ReturnType<typeof setInterval> | null;
}
const tickers = new Map<number, Ticker>();
const subscribers = new Map<number, (onChange: () => void) => () => void>();

function fire(t: Ticker) {
  // A copy: a reader may stop listening while being told.
  for (const fn of [...t.listeners]) fn();
}

function start(ms: number, t: Ticker) {
  const wait = ms - (Date.now() % ms);
  t.lead = globalThis.setTimeout(() => {
    t.lead = null;
    fire(t);
    // The last reader may have left while being told: its ticker is gone, and no timer is started for it.
    if (t.listeners.size === 0) return;
    t.every = globalThis.setInterval(() => fire(t), ms);
  }, wait);
}

function stop(t: Ticker) {
  if (t.lead !== null) globalThis.clearTimeout(t.lead);
  if (t.every !== null) globalThis.clearInterval(t.every);
  t.lead = null;
  t.every = null;
}

/** Tells every reader of every interval now. */
export function tickAll(): void {
  for (const t of [...tickers.values()]) fire(t);
}

function onVisible() {
  if (document.visibilityState === "visible") tickAll();
}
let watching = false;
function watchVisibility(on: boolean) {
  if (typeof document === "undefined" || on === watching) return;
  watching = on;
  if (on) document.addEventListener("visibilitychange", onVisible);
  else document.removeEventListener("visibilitychange", onVisible);
  // A page the browser kept whole and puts back (Back, Forward) is shown again without that event.
  if (typeof window === "undefined") return;
  if (on) window.addEventListener("pageshow", tickAll);
  else window.removeEventListener("pageshow", tickAll);
}

/**
 * The shared tick for `ms`, as a `useSyncExternalStore` subscribe function: the same function for the same interval,
 * so a reader never unsubscribes and subscribes again on a render.
 */
export function subscribeEvery(ms: number): (onChange: () => void) => () => void {
  const known = subscribers.get(ms);
  if (known) return known;
  const subscribe = (onChange: () => void) => {
    let t = tickers.get(ms);
    if (!t) {
      t = { listeners: new Set(), lead: null, every: null };
      tickers.set(ms, t);
    }
    t.listeners.add(onChange);
    if (t.lead === null && t.every === null) start(ms, t);
    watchVisibility(true);
    return () => {
      const cur = tickers.get(ms);
      if (!cur) return;
      cur.listeners.delete(onChange);
      if (cur.listeners.size === 0) {
        stop(cur);
        tickers.delete(ms);
        if (tickers.size === 0) watchVisibility(false);
      }
    };
  };
  subscribers.set(ms, subscribe);
  return subscribe;
}

/** For the tests: how many timers run now (one per interval with readers). */
export function runningTickers(): number {
  let n = 0;
  for (const t of tickers.values()) if (t.lead !== null || t.every !== null) n++;
  return n;
}
