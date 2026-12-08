import type { ReactNode } from "react";
import { LiveAge, LiveFreshBadge } from "@/components/client/ages";
import { RenderStamp } from "@/components/client/render-stamp";
import { SafetyPanel as SafetyPanelClient } from "@/components/client/safety-panel";
import { Badge } from "@/components/ui/badge";
import type { Freshness } from "@/lib/freshness";
import { stampNow } from "@/lib/stamp";
import { failureWords } from "@/lib/desk-data";
import { isNoneYet, sourceWords, type Source } from "@/lib/sources";
import type { Tone, SafetyView } from "@/lib/safety";
import type { Status } from "@/lib/types";

/** A read that failed: said in words, drawn as unknown, never as "ok" and never as "nothing there". */
export function ReadFailed({ what, r, source }: { what: string; r: { ok: false; reason: string; code?: string | null }; source?: Source }) {
  // The api's own "none sent yet" 404 (NO_SNAPSHOT, NO_EDITION) is not a failure: said as not reported, with its source.
  // A bare 404 stays unknown.
  if (isNoneYet(r) && source) return <NotReported what={what} why="Nothing has arrived yet." source={source} />;
  return (
    <p role="status" data-testid="read-failed" className="border-warn bg-warn-bg text-warn rounded-md border p-3 text-sm">
      <strong>{what}: unknown.</strong> {failureWords(r)} It is not known whether anything has arrived.
    </p>
  );
}

/**
 * Something the api has not been sent yet. Always one plain sentence of what is missing, who sends it and which phase
 * delivers it, and the last time anything arrived when that is known. Never drawn by colour alone and never as "ok".
 */
export function NotReported({ what, why, source, last }: { what: string; why: string; source?: Source; last?: string | null }) {
  return (
    <p data-testid="not-reported" className="border-border bg-muted text-muted-foreground rounded-md border border-dashed p-3 text-sm">
      <strong className="text-foreground">{what}: not reported yet.</strong> {why}
      {source ? <> {sourceWords(source)}</> : null}
      {last !== undefined ? <> Last arrival: {last ?? "never"}.</> : null}
    </p>
  );
}

export function Skipped({ n }: { n: number }) {
  return n > 0 ? (
    <p data-testid="skipped" className="text-warn text-xs">
      {n} unreadable {n === 1 ? "row was" : "rows were"} skipped and not drawn.
    </p>
  ) : null;
}

/** How fresh a feed is. The browser keeps the age counting and turns the badge late when its limit passes (client/ages.tsx). */
export function FreshBadge({ f }: { f: Freshness }) {
  return <LiveFreshBadge key={stampNow()} f={f} />;
}

/** "12 s ago" that keeps counting in the browser. */
export function Age({ ageS }: { ageS: number | null }) {
  return <LiveAge key={stampNow()} ageS={ageS} />;
}

export const statusTone = (s: Status): Tone => (s === "ok" ? "good" : s === "degraded" ? "warn" : "bad");
export function StatusBadge({ s }: { s: Status }) {
  return <Badge tone={statusTone(s)}>{s === "ok" ? "OK" : s === "degraded" ? "Degraded" : "Down"}</Badge>;
}

/** The safety tiles (#707). A client component so it can say it is not current when the page stops being redrawn. */
export function SafetyPanel({ view }: { view: SafetyView }) {
  return <SafetyPanelClient key={stampNow()} view={view} />;
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <RenderStamp key={stampNow()} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{title}</h1>
        {children}
      </div>
    </>
  );
}
