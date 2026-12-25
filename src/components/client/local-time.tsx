"use client";

import { useSyncExternalStore } from "react";

const never = () => () => undefined;

/**
 * An instant by the clock of the device it is read on, beside the New York time the page already says: "(Tue 08:41
 * your time)". The server does not know the reader's time zone, so it draws nothing; the browser adds it. A string
 * that is not a time draws nothing.
 */
export function LocalTime({ iso }: { iso: string }) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  const t = Date.parse(iso);
  if (!inBrowser || !Number.isFinite(t)) return null;
  const words = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
  // The space stays outside the span, so a narrow screen may break the line before the bracket and nowhere inside it.
  return (
    <>
      {" "}
      <span data-testid="local-time" className="whitespace-nowrap">
        ({words} your time)
      </span>
    </>
  );
}
