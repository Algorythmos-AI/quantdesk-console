"use client";

import { useEffect, useRef, useState } from "react";

/** A page more than this old is not current: three refreshes were missed (they run every REFRESH_EVERY_MS). */
export const NOT_CURRENT_AFTER_S = 30;
export const REFRESH_EVERY_MS = 10_000;

/**
 * Seconds since this component was mounted on the browser's own clock. A page is redrawn by the server every few
 * seconds; the parent gives its panels a `key` that changes with each redraw, so a fresh mount means "just redrawn".
 * If redraws stop (the console or the network is gone) the age grows, and the panel says it is not current. Only the
 * browser's own clock is compared with itself, so a skewed clock cannot hide a stalled page.
 */
export function useAgeS(): number {
  const mountedAt = useRef(0);
  const [age, setAge] = useState(0);
  useEffect(() => {
    mountedAt.current = Date.now();
    const t = setInterval(() => setAge(Math.floor((Date.now() - mountedAt.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return age;
}
