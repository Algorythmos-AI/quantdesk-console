import { Sourced } from "@/components/client/ages";
import { NotReported, ReadFailed } from "@/components/notices";
import { ProtectedWord, TimelineList } from "@/components/order-parts";
import { Badge } from "@/components/ui/badge";
import { Explain } from "@/components/ui/explain";
import { Card, CardTitle } from "@/components/ui/card";
import type { ApiResult } from "@/lib/api";
import { num, usd } from "@/lib/format";
import { notCleanWords, progressView } from "@/lib/progress-strip";
import { isStale, type Freshness } from "@/lib/freshness";
import { CONTROL_LATE_AFTER_S, label, type SafetyTile } from "@/lib/safety";
import { stampNow } from "@/lib/stamp";
import { SOURCES } from "@/lib/sources";
import type { ArmRecord, Counted, OrderEvent } from "@/lib/types";

/**
 * "Armed" or "Not armed", as the control document said it, judged by that document's own age (`controlFreshness`):
 * past its limit it is an old answer, said "but late"; with no usable time, "age unknown"; and a current one turns late
 * in the browser when no new draw arrives (rule 7). Live and Risk say it the same way, with `ArmNote` under it.
 */
export function ArmWord({ word, tone, cf }: { word: string; tone: "info" | "neutral"; cf: Freshness | null }) {
  if (cf === null || cf.state === "unknown") return <Badge tone="warn" unknown>{word}, age unknown</Badge>;
  if (isStale(cf)) return <Badge tone="warn">{word}, but late</Badge>;
  return <Sourced f={cf} stamp={stampNow()} lateAfterS={CONTROL_LATE_AFTER_S}><Badge tone={tone}>{word}</Badge></Sourced>;
}

/** The sentence under an arming word whose control document is late or of an age not known; nothing while current. */
export function ArmNote({ cf }: { cf: Freshness | null }) {
  const note = cf === null || cf.state === "unknown" ? "The control state carries no usable time, so it is not known how old this is." : isStale(cf) ? "The control state is late: this may no longer hold." : null;
  return note ? <p className="text-warn mt-1 text-xs" data-testid="armed-late">{note}</p> : null;
}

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
  return <ProtectedWord on={p.protected_at_broker} stops={p.stop_order_ids.length} stale={stale} />;
}

/** #631: clean sessions in a row, from the order events of the account the api serves. */
export function ProtectionRecord({ orders }: { orders: ApiResult<Counted<OrderEvent> & { older: boolean }> }) {
  // `older`: the read stopped at its cap with events left unread, so the oldest session it holds is only partly there.
  const progress = orders.ok ? progressView(orders.data.rows, undefined, orders.data.older) : null;
  return (
    <Card aria-labelledby="prog-h" data-testid="progress-strip">
      <CardTitle id="prog-h">Protection record</CardTitle>
      {!progress ? (
        <div className="mt-2"><ReadFailed what="Protection record" r={orders.ok ? { ok: false, reason: "invalid" } : orders} source={SOURCES.orders} /></div>
      ) : (
        <>
          <p className="mt-1 text-sm">
            <strong>{progress.clean}</strong> of {progress.needed} clean sessions in a row.
          </p>
          <Explain summary="What counts as clean">
            <p className="text-muted-foreground text-xs">
              Clean: every entry that filled reached &quot;protected&quot; and nothing was rejected, left unresolved or missing its stop. The live account check and latch checks are not part of this strip. Counted on the account the api serves: the count starts again when the account changes.
            </p>
          </Explain>
          {orders.ok && orders.data.older ? (
            <p data-testid="older-not-shown" className="text-warn mt-1 text-xs">
              Only the newest {num(orders.data.rows.length + orders.data.skipped)} order events were read: sessions older than those are not shown or counted here.
            </p>
          ) : null}
          {progress.marks.length === 0 ? (
            <div className="mt-2"><NotReported what="Sessions" why="No session has been recorded on this account, so the count starts at the first one." source={SOURCES.orders} /></div>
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
          <div key={k} className="border-border bg-inset rounded-card border p-3">
            <dt className="eyebrow">{k}</dt>
            {/* A limit may be as large as the schema allows: on a narrow tile it steps down a size and wraps, never spills. */}
            <dd className="sm:text-figure mt-1 font-mono text-lg tracking-tight tabular-nums [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground mt-2">
        Budgets: {rec.budgets.map((b) => `${label(b.engine)} ${usd(b.usd)}`).join(", ")}; most positions at once {num(rec.max_positions)}.
      </p>
    </>
  );
}


export { TimelineList };
