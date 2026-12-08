"use client";

import { useState } from "react";
import { elapsedS } from "@/lib/freshness";
import { usePerfNow } from "./use-now";

/** A page more than this old is not current: three refreshes were missed (they run every REFRESH_EVERY_MS). */
export const NOT_CURRENT_AFTER_S = 30;
export const REFRESH_EVERY_MS = 10_000;

/**
 * Seconds since this component was mounted on the browser's own clock. A page is redrawn by the server every few
 * seconds; the parent gives its panels a `key` that changes with each redraw, so a fresh mount means "just redrawn".
 * If redraws stop (the console or the network is gone) the age grows, and the panel says it is not current. Only the
 * browser's own clock is compared with itself, so a skewed clock cannot hide a stalled page. It is zero while the
 * server draws the page and while the browser takes it over, so both draw the same thing first.
 */
export function useAgeS(): number {
  // One shared one-second tick for every reader on the page (use-now.ts), read against the browser's monotonic clock.
  const [mountedAt] = useState(() => performance.now());
  return elapsedS(usePerfNow(1000), mountedAt);
}
