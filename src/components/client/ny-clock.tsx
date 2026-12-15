"use client";

import { useSyncExternalStore } from "react";

const FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const STEP_MS = 15_000;
const subscribe = (fn: () => void) => {
  const t = setInterval(fn, STEP_MS);
  return () => clearInterval(t);
};
// Rounded to the step, so a read between two ticks returns the same value and the clock draws once per step.
const nowStep = () => Math.floor(Date.now() / STEP_MS) * STEP_MS;
const onServer = () => null;

/**
 * The time in New York by this browser's clock, the desk's own time zone. It is the reader's clock, not the desk's:
 * it is drawn only once the page is in the browser (the server draws a dash), and it says nothing about any read.
 */
export function NyClock() {
  const now = useSyncExternalStore<number | null>(subscribe, nowStep, onServer);
  return (
    <span data-testid="ny-clock" className="text-muted-foreground font-mono text-xs tabular-nums">
      <time dateTime={now === null ? undefined : new Date(now).toISOString()}>{now === null ? "--:--" : FMT.format(now)}</time> New York
    </span>
  );
}
