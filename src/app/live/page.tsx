import { ControlBar } from "@/components/client/control-bar";
import { ProtectedBadge } from "@/components/desk-parts";
import { FreshBadge, NotReported, PageTitle, ReadFailed, SafetyPanel, StatusBadge } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { loadDesk } from "@/lib/desk-data";
import { freshnessOf, isStale } from "@/lib/freshness";
import { num, price, usd, words } from "@/lib/format";
import { label } from "@/lib/safety";
import { accountsOf, deskSafety } from "@/lib/safety-input";
import { DAY_ONE_CONTRACTS, EQUITY_FRACTION, MAX_ASK_USD, MAX_ENTRY_USD, STARTING_CAPITAL_USD } from "@/lib/capital";
import { SLO_ROWS, sloVerdict } from "@/lib/slo";
import { snapshotSource, SOURCES } from "@/lib/sources";
import type { ArmRecord } from "@/lib/types";
import type { SnapshotRow } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Live" };

/** The arming record's dollar limits: per trade, per day, per week and gross, and each engine's budget. */
function Limits({ rec }: { rec: ArmRecord }) {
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
        <CardTitle id="limits-h">Arming and dollar limits</CardTitle>
        {!d.control.ok ? <div className="mt-2"><ReadFailed what="Arming" r={d.control} /></div> : null}
        {d.control.ok && arm.length === 0 ? <div className="mt-2"><NotReported what="Arming" why="The api lists no account to arm." /></div> : null}
        {arm.map((a) => {
          const live = a.armed && a.record !== null && Date.parse(a.record.expires_at) > d.now.getTime();
          return (
            <div key={a.account_ref} className="mt-2 text-sm" data-testid={`limits-${a.account_ref}`}>
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {a.account_ref}
                {live && a.record ? <><Badge tone="info">Armed</Badge><span className="font-normal">until <time dateTime={a.record.expires_at}>{a.record.expires_at}</time></span></> : <Badge tone="neutral">Not armed</Badge>}
              </p>
              {a.record ? (
                <>
                  {!live ? <p className="text-muted-foreground mt-1 text-xs">The last arming record, shown for reference: it is not in force.</p> : null}
                  <Limits rec={a.record} />
                </>
              ) : (
                <p className="text-muted-foreground mt-1">No arming record yet: the owner sets every dollar limit when arming (the Arm form has no default figure).</p>
              )}
            </div>
          );
        })}
      </Card>

      <Card aria-labelledby="cap-h" data-testid="capital-note">
        <CardTitle id="cap-h">What {usd(STARTING_CAPITAL_USD)} means</CardTitle>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>Day one is {DAY_ONE_CONTRACTS} contract, armed for one session.</li>
          <li>One entry may commit at most {Math.round(EQUITY_FRACTION * 100)}% of equity: {usd(MAX_ENTRY_USD)}. One contract is 100 × its ask, so the gateway sizes a contract only when its ask is <strong>{usd(MAX_ASK_USD)} or less</strong>; a dearer one is refused with SIZE_ZERO.</li>
          <li>Under US$2,000 of equity the broker gives 1x buying power and no shorting.</li>
        </ul>
        <p className="text-muted-foreground mt-2 text-xs">These figures are constants in the console (<code>src/lib/capital.ts</code>), not read from the gateway. They follow review finding C8, which waits on the owner&apos;s limits and on whether the {Math.round(EQUITY_FRACTION * 100)}% fraction stays.</p>
      </Card>

      {d.engines.map((e) => {
        const r = d.snapshots[e];
        const snap = r && r.ok ? r.data.rows[0] : undefined;
        return (
          <Card key={e} aria-labelledby={`eng-${e}`} data-testid={`engine-${e}`}>
            <CardTitle id={`eng-${e}`}>{label(e)}</CardTitle>
            {!r || !r.ok ? (
              <div className="mt-2"><ReadFailed what={`${label(e)} snapshot`} r={r ?? { ok: false, reason: "unavailable" }} source={snapshotSource(e)} /></div>
            ) : !snap ? (
              <div className="mt-2"><NotReported what={`${label(e)} snapshot`} why="The api holds no snapshot for it." source={snapshotSource(e)} last={null} /></div>
            ) : (
              <EnginePanel snap={snap} />
            )}
          </Card>
        );
      })}

      <Card aria-labelledby="rec-h">
        <CardTitle id="rec-h">Reconcile</CardTitle>
        {!d.health.ok ? (
          <div className="mt-2"><ReadFailed what="Reconcile state" r={d.health} source={SOURCES.reconcile} /></div>
        ) : !exec ? (
          <div className="mt-2"><NotReported what="Reconcile state" why="The execution service has not reported." source={SOURCES.reconcile} /></div>
        ) : !reconcile ? (
          <div className="mt-2"><NotReported what="Reconcile state" why="Execution's heartbeat carries no reconcile check." source={SOURCES.reconcile} /></div>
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
                      <ProtectedBadge p={p} stale={stale} />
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
