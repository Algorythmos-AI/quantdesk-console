"use client";

// How many of the page's own links have a navigation under way (nav-tabs.tsx, PendingMark). The timed refresh reads it
// and waits: a refresh is never started on top of a page that is still arriving.
let navigating = 0;

export function navStarted(): () => void {
  navigating += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    navigating -= 1;
  };
}

export const navPending = (): boolean => navigating > 0;

/** True while any part of the page still shows its "being read" placeholder: the server's draw has not all arrived. */
export const drawArriving = (): boolean => document.querySelector("[data-pending]") !== null;

// Who wants to know when a timed refresh has landed (live-link.tsx tells them). The page-level error screen listens:
// it tries its page again with each draw that arrives, on the one refresh rhythm the page already has.
const landedListeners = new Set<() => void>();

export function onDrawLanded(fn: () => void): () => void {
  landedListeners.add(fn);
  return () => {
    landedListeners.delete(fn);
  };
}

export function drawLanded(): void {
  for (const fn of [...landedListeners]) fn();
}
