import { NotReported, ReadFailed } from "@/components/panels";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import type { ApiResult } from "@/lib/api";
import { num, usd } from "@/lib/format";
import type { TimelineRow } from "@/lib/now-state";
import { notCleanWords, progressView } from "@/lib/progress-strip";
import { label, type SafetyTile } from "@/lib/safety";
import { SOURCES } from "@/lib/sources";
import type { ArmRecord, Counted, OrderEvent } from "@/lib/types";

/** One safety tile as a badge and its detail: the same word, tone and dispute rule as the safety panel (#707). */
export function TileBadge({ tile, missing }: { tile: SafetyTile | undefined; missing: string }) {
  if (!tile) return <Badge tone="warn" unknown>{missing}</Badge>;
  return (
    <>
      <Badge tone={tile.tone} unknown={tile.on === null}>{tile.word}</Badge>
      {tile.detail ? <span className="text-xs">{tile.detail}</span> : null}
    </>
  );
}

type Position = { protected_at_broker: boolean; stop_order_ids: string[] };

/** "Protected at broker", per position (#707 rule: a late snapshot or a flag with no stop id is unknown, never protected). */
export function ProtectedBadge({ p, stale }: { p: Position; stale: boolean }) {
  if (stale) return <Badge tone="warn" unknown>Unknown, snapshot late</Badge>;
  if (p.protected_at_broker && p.stop_order_ids.length === 0) return <Badge tone="warn" unknown>Unknown, no stop id</Badge>;
  if (p.protected_at_broker) return <Badge tone="good">Protected · {p.stop_order_ids.length} stop{p.stop_order_ids.length === 1 ? "" : "s"}</Badge>;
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

/** #631: clean sessions in a row toward the go-live gate, from order events. */
export function ProtectionRecord({ orders, limit }: { orders: ApiResult<Counted<OrderEvent>>; limit: number }) {
  const progress = orders.ok ? progressView(orders.data.rows, undefined, orders.data.rows.length + orders.data.skipped >= limit) : null;
  return (
    <Card aria-labelledby="prog-h" data-testid="progress-strip">
      <CardTitle id="prog-h">Protection record toward go-live</CardTitle>
      {!progress ? (
        <div className="mt-2"><ReadFailed what="Protection record" r={orders.ok ? { ok: false, reason: "invalid" } : orders} source={SOURCES.orders} /></div>
      ) : (
        <>
          <p className="mt-1 text-sm">
            <strong>{progress.clean}</strong> of {progress.needed} clean sessions in a row.
          </p>
          <p className="text-muted-foreground text-xs">
            Clean: every entry that filled reached &quot;protected&quot; and nothing was rejected, left unresolved or missing its stop. Reconcile and latch checks are not part of this strip.
          </p>
          {progress.marks.length === 0 ? (
            <div className="mt-2"><NotReported what="Sessions" why="No live session has been recorded, so the count starts at the first one." source={SOURCES.orders} /></div>
          ) : (
            <ol className="mt-2 flex flex-wrap gap-2" aria-label="Recent sessions, oldest first">
              {progress.marks.slice(-progress.needed).map((m) => (
                <li key={m.session} className="border-border rounded-md border p-2 text-xs">
                  <p className="font-mono tabular-nums">{m.session}</p>
                  <Badge tone={m.mark === "clean" ? "good" : "bad"}>{m.mark === "clean" ? "Clean" : "Not clean"}</Badge>
                  {m.reasons.map((x) => <p key={x} className="text-muted-foreground mt-1">{notCleanWords(x)}</p>)}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </Card>
  );
}

/** The arming record's dollar limits: per trade, per day, per week and gross, and each engine's budget. */
export function ArmLimits({ rec }: { rec: ArmRecord }) {
  const rows: [string, string][] = [
    ["Most lost on one trade", usd(rec.per_trade_max_loss_usd)],
    ["Most lost in a day", usd(rec.per_day_max_loss_usd)],
    ["Most lost in a week", usd(rec.per_week_max_loss_usd)],
    ["Most gross exposure", usd(rec.max_gross_usd)],
  ];
  return (
    <>
      <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="dollar-limits">
        {rows.map(([k, v]) => (
          <div key={k} className="border-border rounded-md border p-2">
            <dt className="text-muted-foreground text-xs">{k}</dt>
            <dd className="font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground mt-2">
        Budgets: {rec.budgets.map((b) => `${label(b.engine)} ${usd(b.usd)}`).join(", ")}; most positions at once {num(rec.max_positions)}.
      </p>
    </>
  );
}

