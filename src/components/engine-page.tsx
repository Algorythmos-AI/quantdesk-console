import { FreshBadge, NotReported, PageTitle, ReadFailed, SafetyPanel, Skipped } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { loadDesk } from "@/lib/desk-data";
import { freshnessOf } from "@/lib/freshness";
import { num, price, rMult } from "@/lib/format";
import { hero, ladder, timeline } from "@/lib/now-state";
import { nyDate } from "@/lib/ny";
import { notCleanWords, progressView } from "@/lib/progress-strip";
import { readOrders } from "@/lib/reads";
import { deskSafety } from "@/lib/safety-input";
import { label } from "@/lib/safety";

const ORDER_LIMIT = 500;

/** One engine's page: what it is doing now, how fresh that is, its day, its positions in R, and its protection record. */
export async function EnginePage({ engine, extra }: { engine: string; extra?: React.ReactNode }) {
  const [d, orders] = await Promise.all([loadDesk(), readOrders(engine, ORDER_LIMIT)]);
  const view = deskSafety(d);
  const r = d.snapshots[engine];
  const snap = r && r.ok ? (r.data.rows[0] ?? null) : null;
  const killRoot = d.control.ok ? d.control.data.kill.root.state !== null || d.control.data.kill.root.unreadable : null;
  const ef = d.control.ok ? d.control.data.kill.engines[engine] : undefined;
  const killEngine = ef ? ef.state !== null || ef.unreadable : null;
  const h = hero({ snapshot: snap, killRoot, killEngine });
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  const today = nyDate(d.now.getTime());
  const rows = orders.ok ? timeline(orders.data.rows, today) : [];
  const progress = orders.ok ? progressView(orders.data.rows, undefined, orders.data.rows.length + orders.data.skipped >= ORDER_LIMIT) : null;
  return (
    <>
      <PageTitle title={label(engine)}>
        <FreshBadge f={f} />
      </PageTitle>
      <Card aria-labelledby="now-h" data-testid="now-state">
        <CardTitle id="now-h">Now</CardTitle>
        <p className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={h.tone} unknown={h.word === "Not sent"}>{h.word}</Badge>
          <span className="text-sm">{h.line}</span>
        </p>
        {r && !r.ok ? <div className="mt-2"><ReadFailed what="Snapshot" r={r} /></div> : null}
        {r && r.ok ? <Skipped n={r.data.skipped} /> : null}
      </Card>

      <Card aria-labelledby="day-h">
        <CardTitle id="day-h">Today, New York time</CardTitle>
        {!orders.ok ? (
          <div className="mt-2"><ReadFailed what="Order events" r={orders} /></div>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">No order event today.</p>
        ) : (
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
        )}
        {orders.ok ? <Skipped n={orders.data.skipped} /> : null}
      </Card>

      <Card aria-labelledby="ladder-h">
        <CardTitle id="ladder-h">Positions in R</CardTitle>
        {!snap ? (
          <div className="mt-2"><NotReported what="Positions" why="There is no snapshot to read them from." /></div>
        ) : snap.state.positions.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">No open position.</p>
        ) : (
          snap.state.positions.map((p, i) => {
            const l = f.state === "late" || f.state === "stopped" ? null : ladder(snap.state, i);
            return (
              <div key={`${p.symbol}-${p.occ ?? i}`} className="mt-3" data-testid="ladder">
                <p className="text-sm font-medium">{p.symbol}{p.occ ? ` ${p.occ}` : ""} · qty {num(p.qty)}</p>
                {l ? (
                  <ScrollBox label={`${p.symbol} levels in R`}>
                    <table className="w-full text-left text-sm">
                      <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Level</th><th scope="col" className="p-2">Price</th><th scope="col" className="p-2">R</th></tr></thead>
                      <tbody>
                        {l.rungs.map((g) => (
                          <tr key={g.key} className="border-border border-t"><td className="p-2"><Badge tone={g.tone}>{g.label}</Badge></td><td className="p-2 tabular-nums">{price(g.price)}</td><td className="p-2 tabular-nums">{rMult(g.r, 0)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </ScrollBox>
                ) : (
                  <p className="text-muted-foreground text-sm">No ladder: {f.state === "late" || f.state === "stopped" ? "the snapshot is late." : "its resting stop is not among the working orders, so its risk is not known."}</p>
                )}
              </div>
            );
          })
        )}
      </Card>

      <Card aria-labelledby="prog-h" data-testid="progress-strip">
        <CardTitle id="prog-h">Protection record toward go-live</CardTitle>
        {!progress ? (
          <div className="mt-2"><ReadFailed what="Protection record" r={orders.ok ? { ok: false, reason: "invalid" } : orders} /></div>
        ) : (
          <>
            <p className="mt-1 text-sm">
              <strong>{progress.clean}</strong> of {progress.needed} clean sessions in a row.
            </p>
            <p className="text-muted-foreground text-xs">
              Clean: every entry that filled reached &quot;protected&quot; and nothing was rejected, left unresolved or missing its stop. Reconcile and latch checks are not part of this strip.
            </p>
            <ol className="mt-2 flex flex-wrap gap-2" aria-label="Recent sessions, oldest first">
              {progress.marks.slice(-progress.needed).map((m) => (
                <li key={m.session} className="border-border rounded-md border p-2 text-xs">
                  <p className="font-mono tabular-nums">{m.session}</p>
                  <Badge tone={m.mark === "clean" ? "good" : "bad"}>{m.mark === "clean" ? "Clean" : "Not clean"}</Badge>
                  {m.reasons.map((x) => <p key={x} className="text-muted-foreground mt-1">{notCleanWords(x)}</p>)}
                </li>
              ))}
              {progress.marks.length === 0 ? <li className="text-muted-foreground text-sm">No session recorded yet.</li> : null}
            </ol>
          </>
        )}
      </Card>
      {extra}
      <SafetyPanel view={view} />
    </>
  );
}
