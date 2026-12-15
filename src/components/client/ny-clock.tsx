"use client";

import { useSyncExternalStore } from "react";

const fmt = (timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const NY = fmt("America/New_York");
const SYDNEY = fmt("Australia/Sydney");

const STEP_MS = 15_000;
const subscribe = (fn: () => void) => {
  const t = setInterval(fn, STEP_MS);
  return () => clearInterval(t);
};
// Rounded to the step, so a read between two ticks returns the same value and the clock draws once per step.
const nowStep = () => Math.floor(Date.now() / STEP_MS) * STEP_MS;
const onServer = () => null;

function ZoneClock({ f, place, testId }: { f: Intl.DateTimeFormat; place: string; testId: string }) {
  const now = useSyncExternalStore<number | null>(subscribe, nowStep, onServer);
  return (
    <span data-testid={testId} className="text-muted-foreground font-mono text-xs whitespace-nowrap tabular-nums">
      <time dateTime={now === null ? undefined : new Date(now).toISOString()}>{now === null ? "--:--" : f.format(now)}</time> {place}
    </span>
  );
}

/**
 * The time in New York, the desk's own time zone, and in Sydney, the owner's, by this browser's clock. It is the
 * reader's clock, not the desk's: it is drawn only once the page is in the browser (the server draws a dash), and it
 * says nothing about any read.
 */
export function NyClock() {
  return <ZoneClock f={NY} place="New York" testId="ny-clock" />;
}

export function SydneyClock() {
  return <ZoneClock f={SYDNEY} place="Sydney" testId="sydney-clock" />;
}
