import type { ReactNode } from "react";
import { LiveAge, LiveFreshBadge } from "@/components/client/ages";
import { RenderStamp } from "@/components/client/render-stamp";
import { Badge } from "@/components/ui/badge";
import type { Freshness } from "@/lib/freshness";
import { stampNow } from "@/lib/stamp";
import type { Tone } from "@/lib/safety";
import type { CheckStatus, Status } from "@/lib/types";

export { AccountsSkipped, NotReported, ReadFailed, Skipped } from "@/components/notices";

/** How fresh a feed is. The browser keeps the age counting and turns the badge late when its limit passes (client/ages.tsx). */
export function FreshBadge({ f }: { f: Freshness }) {
  return <LiveFreshBadge f={f} stamp={stampNow()} />;
}

/** "12 s ago" that keeps counting in the browser. */
export function Age({ ageS }: { ageS: number | null }) {
  return <LiveAge ageS={ageS} stamp={stampNow()} />;
}

export const statusTone = (s: Status): Tone => (s === "ok" ? "good" : s === "degraded" ? "warn" : "bad");
export function StatusBadge({ s }: { s: CheckStatus }) {
  // A status that is not one of core's words is never drawn as OK: an icon and the words, like any unknown (rule 7).
  if (s === "unknown") return <Badge tone="warn" unknown>Unknown status</Badge>;
  return <Badge tone={statusTone(s)}>{s === "ok" ? "OK" : s === "degraded" ? "Degraded" : "Down"}</Badge>;
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <RenderStamp stamp={stampNow()} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{title}</h1>
        {children}
      </div>
    </>
  );
}
