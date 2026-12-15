"use client";

import { useSyncExternalStore } from "react";
import { elapsedS, type Seen } from "@/lib/freshness";
import { subscribeEvery } from "./use-now";

/** A page more than this old is not current: three refreshes were missed (they run every REFRESH_EVERY_MS). */
export const NOT_CURRENT_AFTER_S = 30;
export const REFRESH_EVERY_MS = 10_000;

// When the browser first saw each server draw, by the draw's stamp (the server's time at that draw, stamp.ts). Kept
// outside any component, so a draw the browser puts back on screen later (Back, a restored page) is as old as when it
// first arrived, not as young as the moment it was put back.
const firstSeen = new Map<number, Seen>();
/** One stamp per draw and a draw every ten seconds: about an hour of draws. */
const KEEP = 400;
/** The newest stamp that has been dropped from the map. A stamp at or under it was seen long ago. */
let droppedUpTo = -Infinity;
const LONG_AGO_MS = 3_600_000;

const nowSeen = (): Seen => ({ wallMs: Date.now(), monoMs: performance.now() });

function seenAt(stamp: number): Seen {
  let s = firstSeen.get(stamp);
  if (!s) {
    const now = nowSeen();
    // A stamp that was dropped is an old draw coming back: it is old, never new again.
    s = stamp <= droppedUpTo ? { wallMs: now.wallMs - LONG_AGO_MS, monoMs: now.monoMs - LONG_AGO_MS } : now;
    firstSeen.set(stamp, s);
    if (firstSeen.size > KEEP) {
      for (const k of [...firstSeen.keys()].sort((a, b) => a - b).slice(0, firstSeen.size - KEEP)) {
        firstSeen.delete(k);
        droppedUpTo = Math.max(droppedUpTo, k);
      }
    }
  }
  return s;
}

const zero = () => 0;
const no = () => false;

/** The same answer as `useOlderThan`, asked once, now: for a check at the moment of sending. */
export function olderThan(stamp: number | null, limitS: number): boolean {
  return stamp !== null && elapsedS(seenAt(stamp), nowSeen()) > limitS;
}

/**
 * Whether the draw stamped `stamp` was first seen more than `limitS` seconds ago, on the same shared tick and the same
 * two clocks as `useAgeS`. The reader is drawn again only when the answer changes. False for no stamp, and while the
 * server draws the page.
 */
export function useOlderThan(stamp: number | null, limitS: number): boolean {
  return useSyncExternalStore(subscribeEvery(1000), () => stamp !== null && elapsedS(seenAt(stamp), nowSeen()) > limitS, no);
}

/**
 * Seconds since the browser first saw the server draw stamped `stamp`, on one shared one-second tick (use-now.ts).
 * A page is redrawn by the server every few seconds and each draw has a new stamp, so a new draw starts at zero. If
 * redraws stop (the console or the network is gone) the age grows, and the panels say they are not current. Only the
 * browser's own clocks are compared with themselves, both of them (`elapsedS`), so neither a clock that was set back
 * nor a sleep the monotonic clock did not count can make an old draw look young. It is zero while the server draws the
 * page and while the browser takes it over, so both draw the same thing first.
 */
export function useAgeS(stamp: number): number {
  return useSyncExternalStore(subscribeEvery(1000), () => elapsedS(seenAt(stamp), nowSeen()), zero);
}
