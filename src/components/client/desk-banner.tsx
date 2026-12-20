"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Tone } from "@/lib/safety";
import { deskBanner, heldAfter, type DeskHeld, type DeskStateRead } from "@/lib/desk-state";
import { useAgeS } from "./currency";
import type { MarketPlan } from "@/lib/market-phase";
import { MarketPhase } from "./market-phase";
import type { EnvView } from "@/lib/desk-env";
import { EnvBadge } from "./env-badge";
import { NyClock, SydneyClock } from "./ny-clock";
import { StopControl, StopOutcomeDone, StopOutcomeOpen } from "./stop-control";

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
 * The strip at the top of every page: the account's environment (PAPER, LIVE or unknown, D-032; env-badge.tsx), armed or not and when the arming ends, any kill the control state holds, and how
 * old the read behind it is (lib/desk-state.ts); the market phase from the session calendar (market-phase.tsx); the
 * time in New York and Sydney; and Stop (stop-control.tsx). It stays in view while the page scrolls.
 *
 * The frame hands it the read of each draw as a promise and it never waits on it: it is on the page at once, says
 * "being read" until the first answer, and after that shows the last answer at its true age until the next one is
 * in. So a read that is slow or never answers holds back no page, no tab click and no kill. The age counts on in the
 * browser from the moment the draw arrived, so a line that is no longer refreshed stops saying "armed" or "not
 * armed" by itself.
 *
 * It is not a live region: the age changes every second, and the owner controls announce their own answers.
 */
export function DeskBanner({ read, market, env, stamp }: { read: Promise<DeskStateRead | null>; market: Promise<MarketPlan | null>; env: Promise<EnvView | null>; stamp: number }) {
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
  const calm = v.state === "armed" || v.state === "idle";
  return (
    <>
      <aside aria-label="Armed and kill state" data-testid="desk-banner" data-state={v.state} className="border-border bg-card/90 sticky top-0 z-40 border-b backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          <span aria-hidden className={cn("w-1 self-stretch rounded-full", STRIP[v.tone])} />
          <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <EnvBadge read={env} stamp={stamp} />
            <Badge tone={v.tone} unknown={v.state === "unknown"} size="md">
              {v.word}
            </Badge>
            {v.armEnds ? (
              <span data-testid="arm-ends" className="text-xs font-medium whitespace-nowrap">
                {v.armEnds}
              </span>
            ) : null}
            <span className={cn("hidden md:inline", calm && "text-muted-foreground")}>{v.line}</span>
          </p>
          {/* On a phone the market, clocks and age take their own row under the badge and Stop; from md they sit beside them. */}
          <span className="order-3 flex basis-full flex-wrap items-center gap-x-3 gap-y-1 md:order-none md:basis-auto md:shrink-0 md:justify-end">
            <MarketPhase read={market} stamp={stamp} />
            <span className="flex items-center gap-2">
              <NyClock />
              <SydneyClock />
            </span>
            {v.age ? <span className="text-muted-foreground text-xs">{v.age}</span> : null}
          </span>
          {/* Stop is drawn with the strip, before any read answers, and needs none. */}
          <StopControl />
          {/* On a phone the line takes its own row, at full width, whenever it carries a warning; a calm line ("not
              armed", "armed") folds away there, its badge says it. */}
          {calm ? null : <p className="order-2 basis-full text-sm md:hidden">{v.line}</p>}
        </div>
        {/* A kill on its way, or not answered done, stays in view here wherever the page is scrolled. */}
        <StopOutcomeOpen />
      </aside>
      {/* A call answered done sits under the strip, not in it: it scrolls away with the page. */}
      <StopOutcomeDone />
    </>
  );
}
