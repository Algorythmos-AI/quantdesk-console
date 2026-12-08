"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { describeAge } from "@/lib/freshness";
import { ageSafetyView, type SafetyView, type Tone } from "@/lib/safety";
import { NOT_CURRENT_AFTER_S, useAgeS } from "./currency";

const OVERALL: Record<SafetyView["overall"] | "not_current", { tone: Tone; word: string; line: string }> = {
  on: { tone: "bad", word: "A switch is on", line: "At least one kill or latch is in force." },
  unknown: { tone: "warn", word: "Not known", line: "At least one source is missing or in dispute. This is not an all-clear." },
  stale: { tone: "warn", word: "A source is late", line: "Every switch reads off, but a source is late, so it may no longer hold." },
  clear: { tone: "good", word: "All clear", line: "Every switch reads off from a fresh source." },
  not_current: { tone: "warn", word: "Not current", line: "This page has stopped refreshing, so none of it can be trusted as the present state. Reload it." },
};

/**
 * The safety tiles: three states, never colour alone, and never "all clear" while a source is stale, unknown or in
 * dispute (#707), nor once the page itself has stopped being redrawn. The sources' ages count on in the browser. A "switch is on" stays shown: a stopped page
 * never hides a kill, it only stops claiming that nothing is wrong.
 */
export function SafetyPanel({ view: drawn }: { view: SafetyView }) {
  const age = useAgeS();
  // Every source is as old as the server found it plus the time since: one that passes its limit here turns late here.
  const view = ageSafetyView(drawn, age);
  const stalled = age > NOT_CURRENT_AFTER_S;
  const overall = stalled && view.overall !== "on" ? "not_current" : view.overall;
  const o = OVERALL[overall];
  return (
    <Card aria-labelledby="safety-h" data-testid="safety-panel" data-overall={overall}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle id="safety-h">Safety switches</CardTitle>
        <Badge tone={o.tone} unknown={overall === "unknown" || overall === "not_current"}>
          {o.word}
        </Badge>
      </div>
      <p className="text-muted-foreground mt-1 text-sm">{o.line}</p>
      <ul className={`mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 ${stalled ? "opacity-60" : ""}`}>
        {view.tiles.map((t) => (
          <li key={t.key} data-testid={`tile-${t.key}`} data-on={String(t.on)} className="border-border rounded-md border p-3">
            <p className="text-muted-foreground text-xs">{t.label}</p>
            <p className="mt-1">
              <Badge tone={t.tone} unknown={t.on === null}>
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
            {s.label} {s.state === "read" ? (s.fresh && s.fresh.state !== "unknown" ? describeAge(s.fresh.ageS) : "read, age unknown") : s.state === "no_data" ? "none sent yet" : "unreadable"}
            {s.stale ? " (late)" : ""}
          </span>
        ))}
      </p>
    </Card>
  );
}
