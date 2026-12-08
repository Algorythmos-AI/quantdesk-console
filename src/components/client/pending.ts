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
