"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { marketView, type MarketPlan } from "@/lib/market-phase";
import { useAgeS } from "./currency";

// Open is said in the tone of information, not of safety: an open market is neither good nor bad for the desk.
// The plan shown, held outside the component like the strip's own read: the frame is not drawn again from page to
// page, and the phase must not wait for anything.
let held: { plan: MarketPlan | null; stamp: number } | null = null;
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
 * Market open or closed, from the session calendar the frame reads with each draw, and the time to the next change,
 * counted on in the browser from the draw (lib/market-phase.ts). A calendar that cannot be read is said so: "Market
 * hours not known". It never waits on the read, and says nothing until the first answer is in.
 */
export function MarketPhase({ read, stamp }: { read: Promise<MarketPlan | null>; stamp: number }) {
  const h = useSyncExternalStore(subscribe, heldNow, nothing);
  useEffect(() => {
    let gone = false;
    const take = (plan: MarketPlan | null) => {
      // An answer from an older draw than the one held is left out.
      if (gone || (held !== null && stamp < held.stamp)) return;
      held = { plan, stamp };
      for (const fn of [...listeners]) fn();
    };
    read.then(take, () => take(null));
    return () => {
      gone = true;
    };
  }, [read, stamp]);
  const since = useAgeS(h?.stamp ?? 0);
  if (h === null) return null;
  const v = marketView(h.plan, since);
  return (
    <span data-testid="market-phase" data-state={v.state} className="flex flex-wrap items-center gap-x-1.5 text-xs">
      <Badge tone={v.state === "open" ? "info" : v.state === "closed" ? "neutral" : "warn"} unknown={v.state === "unknown"}>
        {v.word}
      </Badge>
      {v.next ? <span className="text-muted-foreground whitespace-nowrap">{v.next}</span> : null}
    </span>
  );
}
