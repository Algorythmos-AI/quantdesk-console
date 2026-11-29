import type { ReactNode } from "react";
import { RenderStamp } from "@/components/client/render-stamp";
import { SafetyPanel as SafetyPanelClient } from "@/components/client/safety-panel";
import { Badge } from "@/components/ui/badge";
import { describeAge, type Freshness } from "@/lib/freshness";
import { stampNow } from "@/lib/stamp";
import { failureWords } from "@/lib/desk-data";
import type { Tone, SafetyView } from "@/lib/safety";
import type { Status } from "@/lib/types";

/** A read that failed: said in words, drawn as unknown, never as "ok" and never as "nothing there". */
export function ReadFailed({ what, r }: { what: string; r: { ok: false; reason: string } }) {
  return (
    <p role="status" data-testid="read-failed" className="border-warn bg-warn-bg text-warn rounded-md border p-3 text-sm">
      <strong>{what}: unknown.</strong> {failureWords(r)}
    </p>
  );
}

export function NotReported({ what, why }: { what: string; why: string }) {
  return (
    <p data-testid="not-reported" className="border-border bg-muted text-muted-foreground rounded-md border border-dashed p-3 text-sm">
      <strong>{what}: not reported.</strong> {why}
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

const FRESH_WORDS = { fresh: "Fresh", late: "Late", stopped: "Stopped", unknown: "Unknown" } as const;
const FRESH_TONE: Record<Freshness["state"], Tone> = { fresh: "good", late: "warn", stopped: "bad", unknown: "neutral" };

export function FreshBadge({ f }: { f: Freshness }) {
  return (
    <Badge tone={FRESH_TONE[f.state]} unknown={f.state === "unknown"}>
      {FRESH_WORDS[f.state]} · {describeAge(f.ageS)}
    </Badge>
  );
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
