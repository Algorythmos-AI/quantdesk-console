"use client";

import type { Outcome } from "@/lib/control-form";

// The api's answer to the last control call, and whether a call is on its way. Both are kept outside any component,
// as the control bar's lists are (control-bar-host.tsx): the bar is drawn anew when the error screen tries its page
// again and when the page comes back, and what the api answered to a kill must still be on screen then. It is
// replaced by the next call's answer, and by nothing else.
let outcome: Outcome | null = null;
let posting = false;
const listeners = new Set<() => void>();

export function subscribeControlOutcome(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const controlOutcomeNow = (): Outcome | null => outcome;

export function setControlOutcome(next: Outcome | null): void {
  if (next === outcome) return;
  outcome = next;
  for (const fn of [...listeners]) fn();
}

/** True while a control call has been sent and its answer is not in. */
export const controlPosting = (): boolean => posting;

/**
 * Marks a control call as begun, at once and not at the next draw: false when one is already on its way, and the
 * caller then sends nothing. Two clicks in one moment are one call.
 */
export function beginControlPost(): boolean {
  if (posting) return false;
  posting = true;
  return true;
}

export function endControlPost(): void {
  posting = false;
}
