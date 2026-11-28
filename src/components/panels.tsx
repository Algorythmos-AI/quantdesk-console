import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { describeAge, type Freshness } from "@/lib/freshness";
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

const OVERALL: Record<SafetyView["overall"], { tone: Tone; word: string; line: string }> = {
  on: { tone: "bad", word: "A switch is on", line: "At least one kill or latch is in force." },
  unknown: { tone: "warn", word: "Not known", line: "At least one source is missing or in dispute. This is not an all-clear." },
  stale: { tone: "warn", word: "A source is late", line: "Every switch reads off, but a source is late, so it may no longer hold." },
  clear: { tone: "good", word: "All clear", line: "Every switch reads off from a fresh source." },
};

/** The safety tiles: three states, never colour alone, and never "all clear" while a source is stale or unknown (#707). */
export function SafetyPanel({ view }: { view: SafetyView }) {
  const o = OVERALL[view.overall];
  return (
    <Card aria-labelledby="safety-h" data-testid="safety-panel" data-overall={view.overall}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle id="safety-h">Safety switches</CardTitle>
        <Badge tone={o.tone} unknown={view.overall === "unknown"}>
          {o.word}
        </Badge>
      </div>
      <p className="text-muted-foreground mt-1 text-sm">{o.line}</p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {view.tiles.map((t) => (
          <li key={t.key} data-testid={`tile-${t.key}`} data-on={String(t.on)} className="border-border rounded-md border p-3">
            <p className="text-muted-foreground text-xs">{t.label}</p>
            <p className="mt-1">
              <Badge tone={t.tone} unknown={t.on === null && t.kind !== "arm" ? true : t.on === null}>
                {t.word}
              </Badge>
            </p>
            {t.detail ? <p className="text-muted-foreground mt-1 text-xs">{t.detail}</p> : null}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-3 text-xs">
        Sources:{" "}
        {view.sources.map((s, i) => (
          <span key={s.key}>
            {i > 0 ? " · " : ""}
            {s.label} {s.state === "read" ? (s.fresh ? describeAge(s.fresh.ageS) : "read") : s.state === "no_data" ? "no data" : "unreadable"}
            {s.stale ? " (late)" : ""}
          </span>
        ))}
      </p>
    </Card>
  );
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-bold">{title}</h1>
      {children}
    </div>
  );
}
