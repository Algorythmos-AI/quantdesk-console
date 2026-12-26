"use client";

import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { agedBy, describeAge, duration, heartbeatView, isStale, markAge, type Freshness } from "@/lib/freshness";
import type { Tone } from "@/lib/safety";
import { useAgeS } from "./currency";

// Ages that keep counting in the browser. The server draws each one from the api's own figure; from then on the
// browser adds the seconds that have passed since this draw reached it (`useAgeS`, one shared tick for the page), so
// an age grows and a badge passes its limit between two redraws. Each takes the `stamp` of the server draw it came
// with (lib/stamp.ts): a new draw has a new stamp, which is what restarts the count. The server's value is what is
// drawn first.

const FRESH_WORDS = { fresh: "Fresh", late: "Late", stopped: "Stopped", unknown: "Unknown" } as const;
const FRESH_TONE: Record<Freshness["state"], Tone> = { fresh: "good", late: "warn", stopped: "bad", unknown: "neutral" };

/** How fresh a feed is, as a badge: it turns late, then stopped, in the browser when its limit passes. */
export function LiveFreshBadge({ f, stamp }: { f: Freshness; stamp: number }) {
  const now = agedBy(f, useAgeS(stamp));
  return (
    <span className="inline-flex" data-testid="fresh-badge" data-fresh={now.state}>
      <Badge tone={FRESH_TONE[now.state]} unknown={now.state === "unknown"}>
        {now.state === "unknown" ? "No data yet" : `${FRESH_WORDS[now.state]} · ${describeAge(now.ageS)}`}
      </Badge>
    </span>
  );
}

/** "12 s ago", counting. `ageS` null is "not sent". */
export function LiveAge({ ageS, stamp }: { ageS: number | null; stamp: number }) {
  const more = useAgeS(stamp);
  return <span data-testid="live-age">{describeAge(ageS === null ? null : ageS + more)}</span>;
}

/** A length of time that is still running ("In trade"), counting. */
export function LiveDuration({ s, stamp }: { s: number; stamp: number }) {
  const more = useAgeS(stamp);
  return <>{duration(s + more)}</>;
}

/** An engine's heartbeat: good only while it is within `maxS` and its snapshot is not late, judged on every tick. */
export function LiveHeartbeat({ atSnapshotS, maxS, snapshot, stamp }: { atSnapshotS: number; maxS: number; snapshot: Freshness; stamp: number }) {
  // Judged as execution judged it when it made the snapshot; the time since is the snapshot's own age, and a late
  // snapshot makes the heartbeat not current. Adding the two would call a healthy engine silent half of every cycle.
  const aged = agedBy(snapshot, useAgeS(stamp));
  const v = heartbeatView(atSnapshotS, maxS, isStale(aged), aged.state === "unknown");
  return (
    <Badge tone={v.ok ? "good" : "bad"}>
      {Number.isFinite(atSnapshotS) && atSnapshotS >= 0 ? `${Math.round(atSnapshotS)} s old when the snapshot was made` : "age not known"}
      {v.note ? `, ${v.note}` : ""}
    </Badge>
  );
}

/**
 * A figure that rests on a position's mark: the mark itself, the open P&L, R now. While the mark is current it is drawn
 * as it is. Once the snapshot is late or the quote behind the mark is older than the limit, it is dimmed and labelled
 * "old mark", so it is not read as a current number.
 */
export function MarkFigure({ markAgeS, snapshot, rowsLate = false, showAge, stamp, children }: { markAgeS: number | null; snapshot: Freshness; rowsLate?: boolean; showAge?: boolean; stamp: number; children: ReactNode }) {
  const more = useAgeS(stamp);
  const age = markAgeS === null ? null : markAgeS + more;
  // Rows that may be behind (the stream is silent, the browser offline, a read failed): a newer price could be waiting,
  // so the mark is not drawn as current whatever its age.
  const state = markAge({ markAgeS: age, snapshotLate: rowsLate || isStale(agedBy(snapshot, more)) });
  return (
    <span data-mark={state}>
      <span className={state === "current" ? undefined : "text-muted-foreground"}>{children}</span>
      {state !== "current" ? <span className="text-warn block text-xs font-semibold">{state === "old" ? "old mark" : "old mark, no time sent"}</span> : null}
      {showAge && age !== null ? <span className="text-muted-foreground block text-xs">{describeAge(age)}</span> : null}
    </span>
  );
}

/**
 * Words the server worked out from a source that was current when it drew them: "Armed, flat", "None", "Protected",
 * "Off". They are true of that source, not of now. Once the source passes its limit in the browser, with no new draw,
 * they are dimmed and marked "late", like the freshness badge beside them: an old answer is not left reading as the
 * present state. A source that was already late at the draw is not marked here: the server's own words say so.
 */
export function Sourced({ f, stamp, lateAfterS, children }: { f: Freshness | null; stamp: number; lateAfterS?: number; children: ReactNode }) {
  const more = useAgeS(stamp);
  const late = f !== null && !isStale(f) && isStale(agedBy(f, more, lateAfterS));
  if (!late) return <>{children}</>;
  return (
    <span data-sourced="late" className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="opacity-60">{children}</span>
      <span className="text-warn text-xs font-semibold">late: this may no longer hold</span>
    </span>
  );
}

/**
 * Sentences that rest on a source: `children` while it is within its limit, and `late` once it passes the limit in the
 * browser with no new draw. A badge can carry a mark beside it (`Sourced`); a sentence says it itself, so the server
 * draws both and the browser picks. One already late at the draw is worded so by the server, and is left as it is.
 */
export function AgedWords({ f, stamp, lateAfterS, late, children }: { f: Freshness | null; stamp: number; lateAfterS?: number; late: ReactNode; children: ReactNode }) {
  const more = useAgeS(stamp);
  return <>{f !== null && !isStale(f) && isStale(agedBy(f, more, lateAfterS)) ? late : children}</>;
}

/**
 * A block of figures from one source (a tile, a row of tiles). Unlike `Sourced`, which marks a word that already says
 * its own age, a figure cannot say it is late: so this marks the block whenever its source is late, already at the
 * draw or later in the browser, and when the source's age is not known at all. The figures stay at full contrast, with
 * the reason above them, in a frame; nothing is hidden or faded.
 */
export function SourcedBlock({ f, stamp, lateAfterS, children, className }: { f: Freshness | null; stamp: number; lateAfterS?: number; children: ReactNode; className?: string }) {
  const more = useAgeS(stamp);
  const unknown = f === null || f.state === "unknown";
  const late = !unknown && isStale(agedBy(f, more, lateAfterS));
  if (!late && !unknown) return <div className={className}>{children}</div>;
  return (
    // Framed, not faded: a dimmed figure would fail contrast, and the frame and its words say "late" plainly.
    <div data-sourced-block={late ? "late" : "unknown"} className={cn("border-warn/70 bg-warn-bg/30 rounded-card border border-dashed p-2", className)}>
      <p className="text-warn mb-1.5 flex items-center gap-1 text-xs font-semibold">
        <TriangleAlert aria-hidden className="size-3.5" strokeWidth={2.5} />
        {late ? "Late figures: these may no longer hold" : "Age not known: these may not be current"}
      </p>
      {children}
    </div>
  );
}

/**
 * Time left until `iso`, counted down in the browser from the server's draw: "in 2 h 05 min", then "ended". `drawnAtMs`
 * is the server's clock when it drew the page, so the two clocks are never compared with each other.
 */
export function Countdown({ iso, drawnAtMs, stamp }: { iso: string; drawnAtMs: number; stamp: number }) {
  const t = Date.parse(iso);
  const more = useAgeS(stamp);
  if (!Number.isFinite(t)) return null;
  const left = Math.floor((t - drawnAtMs) / 1000) - more;
  return <span data-testid="countdown">{left > 0 ? `in ${duration(left)}` : "ended"}</span>;
}
