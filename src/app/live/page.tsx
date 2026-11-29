import { ControlBar } from "@/components/client/control-bar";
import { FreshBadge, NotReported, PageTitle, ReadFailed, SafetyPanel, StatusBadge } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { loadDesk } from "@/lib/desk-data";
import { freshnessOf, isStale } from "@/lib/freshness";
import { num, price, usd, words } from "@/lib/format";
import { label } from "@/lib/safety";
import { accountsOf, deskSafety } from "@/lib/safety-input";
import { SLO_ROWS, sloVerdict } from "@/lib/slo";
import type { SnapshotRow } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Live" };

function Budget({ s }: { s: SnapshotRow }) {
  const b = s.state;
  const used = b.budget_usd > 0 ? Math.min(100, Math.max(0, (b.used_usd / b.budget_usd) * 100)) : 0;
  return (
    <div>
      <p className="text-sm">
        Used {usd(b.used_usd)} of {usd(b.budget_usd)}; {usd(b.left_usd)} left
      </p>
      <div className="bg-muted mt-1 h-2 rounded" role="presentation">
        <div className="bg-primary h-2 rounded" style={{ width: `${used}%` }} />
      </div>
    </div>
  );
}

export default async function LivePage() {
  const d = await loadDesk();
  const view = deskSafety(d);
  const arm = d.control.ok ? d.control.data.arms : [];
  const exec = d.health.ok ? d.health.data.services.find((s) => s.service === "execution") : undefined;
  const reconcile = exec?.checks?.find((c) => c.name === "reconcile");
  return (
    <>
      <PageTitle title="Live" />
      <SafetyPanel view={view} />
      <ControlBar accounts={accountsOf(d)} engines={d.engines} />

      <Card aria-labelledby="limits-h">
        <CardTitle id="limits-h">Armed limits (dollar latches)</CardTitle>
        {!d.control.ok ? <div className="mt-2"><ReadFailed what="Arming" r={d.control} /></div> : null}
        {arm.map((a) => (
          <div key={a.account_ref} className="mt-2 text-sm" data-testid={`limits-${a.account_ref}`}>
            <p className="font-medium">{a.account_ref}: {a.armed && a.record ? <>armed until <time dateTime={a.record.expires_at}>{a.record.expires_at}</time></> : "not armed"}</p>
            {a.armed && a.record ? (
              <ul className="text-muted-foreground list-disc pl-5">
                <li>Most lost on one trade {usd(a.record.per_trade_max_loss_usd)}, in a day {usd(a.record.per_day_max_loss_usd)}, in a week {usd(a.record.per_week_max_loss_usd)}</li>
                <li>Most gross exposure {usd(a.record.max_gross_usd)}; most positions {num(a.record.max_positions)}</li>
              </ul>
            ) : null}
          </div>
        ))}
      </Card>

      {d.engines.map((e) => {
        const r = d.snapshots[e];
        const snap = r && r.ok ? r.data.rows[0] : undefined;
        return (
          <Card key={e} aria-labelledby={`eng-${e}`} data-testid={`engine-${e}`}>
            <CardTitle id={`eng-${e}`}>{label(e)}</CardTitle>
            {!r || !r.ok ? (
              <div className="mt-2"><ReadFailed what={`${label(e)} snapshot`} r={r ?? { ok: false, reason: "unavailable" }} /></div>
            ) : !snap ? (
              <div className="mt-2"><NotReported what={`${label(e)} snapshot`} why="The api holds no snapshot for it." /></div>
            ) : (
              <EnginePanel snap={snap} />
            )}
          </Card>
        );
      })}

      <Card aria-labelledby="rec-h">
        <CardTitle id="rec-h">Reconcile</CardTitle>
        {!d.health.ok ? (
          <div className="mt-2"><ReadFailed what="Reconcile state" r={d.health} /></div>
        ) : !exec ? (
          <div className="mt-2"><NotReported what="Reconcile state" why="The execution service has not reported." /></div>
        ) : !reconcile ? (
          <div className="mt-2"><NotReported what="Reconcile state" why="Execution's heartbeat carries no reconcile check." /></div>
        ) : (
          <p className="mt-2 text-sm"><StatusBadge s={reconcile.status} /> {reconcile.code ? <span>Code {reconcile.code}.</span> : null}</p>
        )}
      </Card>
    </>
  );
}

function EnginePanel({ snap }: { snap: SnapshotRow }) {
  const s = snap.state;
  const f = freshnessOf({ ageS: snap.age_s, stale: snap.stale });
  const stale = isStale(f);
  return (
    <div className="mt-2 space-y-4">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <FreshBadge f={f} />
        <StatusBadge s={s.health.status} />
        {s.health.codes.length ? <span className="text-muted-foreground">Codes: {s.health.codes.join(", ")}</span> : null}
      </p>
      <Budget s={snap} />
      <p className="text-sm">
        Latches: {s.latches.length ? <Badge tone="bad">{s.latches.join(", ")}</Badge> : <Badge tone={stale ? "warn" : "good"}>{stale ? "None, but late" : "None"}</Badge>}
      </p>

      <div>
        <h3 className="mb-1 text-sm font-semibold">Positions</h3>
        {s.positions.length === 0 ? (
          <p className="text-muted-foreground text-sm">{stale ? "None known (the snapshot is late)." : "None."}</p>
        ) : (
          <ScrollBox label={`${label(s.engine)} positions`}>
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="bg-muted text-xs">
                <tr><th scope="col" className="p-2">Position</th><th scope="col" className="p-2">Qty</th><th scope="col" className="p-2">Avg price</th><th scope="col" className="p-2">Protected at broker</th></tr>
              </thead>
              <tbody>
                {s.positions.map((p, i) => (
                  <tr key={`${p.symbol}-${p.occ ?? i}`} className="border-border border-t" data-testid="position-row">
                    <td className="p-2">{p.symbol}{p.occ ? ` ${p.occ}` : ""}</td>
                    <td className="p-2 tabular-nums">{num(p.qty)}</td>
                    <td className="p-2 tabular-nums">{price(p.avg_price)}</td>
                    <td className="p-2">
                      {stale ? (
                        <Badge tone="warn" unknown>Unknown, snapshot late</Badge>
                      ) : p.protected_at_broker && p.stop_order_ids.length === 0 ? (
                        <Badge tone="warn" unknown>Unknown, no stop id</Badge>
                      ) : p.protected_at_broker ? (
                        <Badge tone="good">Protected · {p.stop_order_ids.length} stop{p.stop_order_ids.length === 1 ? "" : "s"}</Badge>
                      ) : (
                        <Badge tone="bad">Not protected</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        )}
      </div>

      <div>
        <h3 className="mb-1 text-sm font-semibold">Working orders</h3>
        {s.working_orders.length === 0 ? (
          <p className="text-muted-foreground text-sm">{stale ? "None known (the snapshot is late)." : "None."}</p>
        ) : (
          <ScrollBox label={`${label(s.engine)} working orders`}>
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="bg-muted text-xs">
                <tr><th scope="col" className="p-2">Kind</th><th scope="col" className="p-2">Side</th><th scope="col" className="p-2">Type</th><th scope="col" className="p-2">Qty</th><th scope="col" className="p-2">Limit</th><th scope="col" className="p-2">Stop</th><th scope="col" className="p-2">Broker status</th></tr>
              </thead>
              <tbody>
                {s.working_orders.map((o) => (
                  <tr key={o.client_order_id} className="border-border border-t">
                    <td className="p-2">{o.kind}</td><td className="p-2">{o.side}</td><td className="p-2">{words(o.type)}</td>
                    <td className="p-2 tabular-nums">{num(o.qty)}</td><td className="p-2 tabular-nums">{price(o.limit_price)}</td><td className="p-2 tabular-nums">{price(o.stop_price)}</td>
                    <td className="p-2">{o.broker_status ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        )}
      </div>

      <div>
        <h3 className="mb-1 text-sm font-semibold">Service levels</h3>
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {SLO_ROWS.map((row) => {
            const v = s.slo[row.key];
            const verdict = sloVerdict(row, v, s.engine);
            return (
              <li key={row.key} className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{row.label}</span>
                <span className="tabular-nums">{v === null ? "—" : `${num(v, row.unit === "s" ? 0 : 0)} ${row.unit}`}</span>
                {verdict ? <Badge tone={v === null ? "neutral" : verdict.ok ? "good" : "bad"} unknown={v === null}>{v === null ? "Not reported" : verdict.ok ? `Within ${verdict.limit} ${row.unit}` : `Over ${verdict.limit} ${row.unit}`}</Badge> : null}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
