"use client";

import { anySending, askBeforeLeaving, beginCall, dismissCall, endCall, type ControlCall, type Outcome } from "@/lib/control-form";

// The control calls on their way and the api's answers to the last ones. They are kept outside any component, as the
// control bar's lists are (control-bar-host.tsx): the bar is drawn anew when the error screen tries its page again
// and when the page comes back, and what the api answered to a kill must still be on screen then. Each call has its
// own line (lib/control-form.ts `beginCall`): an answer is put on the line of the call it answers, whatever else was
// sent meanwhile. An answer gives way to a later call; a kill's answer that did not say "done" stays until that kill
// is sent again, a clear that covers it is done, or the owner dismisses it.
let calls: readonly ControlCall[] = [];
const listeners = new Set<() => void>();
// A reload or a closed tab can cancel a call that is out: the browser asks before leaving while one is.
const beforeLeaving = (e: BeforeUnloadEvent) => askBeforeLeaving(e, calls);
let asking = false;
const tell = () => {
  // Listened to only while a call is out, so a page with nothing out is left as freely as any other.
  const out = anySending(calls);
  if (typeof window !== "undefined" && out !== asking) {
    if (out) window.addEventListener("beforeunload", beforeLeaving);
    else window.removeEventListener("beforeunload", beforeLeaving);
    asking = out;
  }
  for (const fn of [...listeners]) fn();
};

export function subscribeControlOutcome(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const controlCallsNow = (): readonly ControlCall[] => calls;

/** True while any control call has been sent and its answer is not in. */
export const controlPosting = (): boolean => anySending(calls);

/**
 * Marks the call with `key` as begun, at once and not at the next draw: false when that same call is already on its
 * way, and the caller then sends nothing. Two clicks in one moment are one call. A call with another key is begun
 * whatever else is out: a kill never waits for an arm, a disarm or a clear.
 */
export function beginControlPost(key: string, label: string, what: { kind?: string; scope?: string } = {}): boolean {
  const next = beginCall(calls, key, label, what);
  if (next === null) return false;
  calls = next;
  tell();
  return true;
}

/** The answer to the call with `key` is in. */
export function endControlPost(key: string, outcome: Outcome): void {
  calls = endCall(calls, key, outcome);
  tell();
}

/** The owner dismissed the answered line of `key`. */
export function dismissControlCall(key: string): void {
  calls = dismissCall(calls, key);
  tell();
}

// How many owner-control bars are on the page now (control-bar-host.tsx). The strip at the top says the answers only
// where no bar does, so an answer is said once on a page, wherever its call was sent from.
let bars = 0;

/** A control bar is on the page; the returned function says it has gone. */
export function controlBarShown(): () => void {
  bars += 1;
  tell();
  let gone = false;
  return () => {
    if (gone) return;
    gone = true;
    bars -= 1;
    tell();
  };
}

/** True while a control bar is on the page. */
export const controlBarOnPage = (): boolean => bars > 0;
