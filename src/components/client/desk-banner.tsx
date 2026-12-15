"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Tone } from "@/lib/safety";
import { deskBanner, heldAfter, type DeskHeld, type DeskStateRead } from "@/lib/desk-state";
import { useAgeS } from "./currency";
import { NyClock } from "./ny-clock";
import { StopControl, StopOutcome } from "./stop-control";

const STRIP: Record<Tone, string> = { good: "bg-good", warn: "bg-warn", bad: "bg-bad", info: "bg-info", neutral: "bg-muted-foreground" };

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
 * The strip at the top of every page: armed or not, any kill the control state holds, and how old the read behind it
 * is (lib/desk-state.ts), the time in New York, and Stop (stop-control.tsx). It stays in view while the page scrolls.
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
    <>
      <aside aria-label="Armed and kill state" data-testid="desk-banner" data-state={v.state} className="border-border bg-card/90 sticky top-0 z-40 border-b backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-x-3 px-4 py-2">
          <span aria-hidden className={cn("w-1 self-stretch rounded-full", STRIP[v.tone])} />
          <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <Badge tone={v.tone} unknown={v.state === "unknown"} size="md">
              {v.word}
            </Badge>
            {/* The line is said in full whenever it carries a warning; a calm line folds away on a phone, its badge says it. */}
            <span className={cn("text-muted-foreground", v.state === "armed" || v.state === "idle" ? "hidden md:inline" : "")}>{v.line}</span>
          </p>
          <span className="flex shrink-0 flex-col items-end gap-0.5 sm:flex-row sm:items-center sm:gap-3">
            <NyClock />
            {v.age ? <span className="text-muted-foreground text-xs">{v.age}</span> : null}
          </span>
          {/* Stop is drawn with the strip, before any read answers, and needs none. */}
          <StopControl />
        </div>
      </aside>
      {/* The answers to control calls sit under the strip, not in it: they scroll away with the page, so a done kill does
          not keep a phone's screen. */}
      <StopOutcome />
    </>
  );
}
