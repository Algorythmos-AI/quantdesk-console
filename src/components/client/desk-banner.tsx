"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { deskBanner, heldAfter, type DeskHeld, type DeskStateRead } from "@/lib/desk-state";
import { useAgeS } from "./currency";

// What the line shows, kept outside the component like the safety card's view and the control bar's lists: the frame
// is not drawn again when the owner goes from one page to another, and the line must not wait for anything.
let held: DeskHeld | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const heldNow = () => held;
const nothing = () => null;

/**
 * The line at the top of every page: armed or not, any kill the control state holds, and how old the read behind it
 * is (lib/desk-state.ts). It stays in view while the page scrolls.
 *
 * The frame hands it the read of each draw as a promise and it never waits on it: it is on the page at once, says
 * "being read" until the first answer, and after that shows the last answer at its true age until the next one is
 * in. So a read that is slow or never answers holds back no page, no tab click and no kill. The age counts on in the
 * browser from the moment the draw arrived, so a line that is no longer refreshed stops saying "armed" or "not
 * armed" by itself.
 *
 * It is not a live region: the age changes every second, and the owner controls announce their own answers.
 */
export function DeskBanner({ read, stamp }: { read: Promise<DeskStateRead | null>; stamp: number }) {
  const h = useSyncExternalStore(subscribe, heldNow, nothing);
  useEffect(() => {
    let gone = false;
    const take = (r: DeskStateRead | null) => {
      if (gone) return;
      held = heldAfter(held, r, stamp);
      for (const fn of [...listeners]) fn();
    };
    read.then(take, () => take(null));
    return () => {
      gone = true;
    };
  }, [read, stamp]);
  const since = useAgeS(h?.stamp ?? 0);
  const v = h === null ? deskBanner("reading", 0) : deskBanner(h.read, since, h.failedSince);
  return (
    <aside aria-label="Armed and kill state" data-testid="desk-banner" data-state={v.state} className="border-border bg-card sticky top-0 z-40 border-b">
      <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1.5 text-sm">
        <Badge tone={v.tone} unknown={v.state === "unknown"}>
          {v.word}
        </Badge>
        <span>{v.line}</span>
        {v.age ? <span className="text-muted-foreground text-xs">({v.age})</span> : null}
      </p>
    </aside>
  );
}
