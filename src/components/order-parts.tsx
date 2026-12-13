import { Badge } from "@/components/ui/badge";
import { num } from "@/lib/format";
import type { TimelineRow } from "@/lib/now-state";

// Parts drawn from order events and positions, by the server's panels and by the browser's alike.

/** "Protected at broker", per position (#707 rule: a late snapshot or a flag with no stop id is unknown, never protected). */
export function ProtectedWord({ on, stops, stale, ageUnknown = false }: { on: boolean; stops: number; stale: boolean; ageUnknown?: boolean }) {
  if (stale) return <Badge tone="warn" unknown>{ageUnknown ? "Unknown, snapshot age not known" : "Unknown, snapshot late"}</Badge>;
  if (on && stops === 0) return <Badge tone="warn" unknown>Unknown, no stop id</Badge>;
  if (on) return <Badge tone="good">Protected · {stops} stop{stops === 1 ? "" : "s"}</Badge>;
  return <Badge tone="bad">Not protected</Badge>;
}

/** Every order event of the day, oldest first. */
export function TimelineList({ rows }: { rows: TimelineRow[] }) {
  return (
    <ol className="mt-2 space-y-1" data-testid="timeline">
      {rows.map((t) => (
        <li key={t.id} className="flex flex-wrap items-center gap-2 text-sm">
          <time className="text-muted-foreground font-mono text-xs tabular-nums">{t.time}</time>
          <Badge tone={t.tone}>{t.words}</Badge>
          {t.code ? <span className="text-muted-foreground text-xs">{t.code}</span> : null}
          {t.qty ? <span className="text-xs tabular-nums">qty {num(t.qty)}</span> : null}
        </li>
      ))}
    </ol>
  );
}
