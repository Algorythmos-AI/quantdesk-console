"use client";

import { NOT_CURRENT_AFTER_S, useAgeS } from "./currency";

/** On every page: a banner when the page has stopped being redrawn, so an old page never reads as the current desk. */
export function RenderStamp({ stamp }: { stamp: number }) {
  const age = useAgeS(stamp);
  if (age <= NOT_CURRENT_AFTER_S) return null;
  return (
    <p role="alert" data-testid="not-current" className="border-warn bg-warn-bg text-warn rounded-md border p-3 text-sm font-semibold">
      This page has not been refreshed for {age} s. What it shows may be out of date: reload it.
    </p>
  );
}
