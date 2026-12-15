import Link from "next/link";
import { PendingMark } from "@/components/client/pending-mark";
import { Sourced, SourcedBlock } from "@/components/client/ages";
import { controlLists, Controls, headStart, Late, Pane, Safety, When } from "@/components/pane";
import { Age, FreshBadge, PageTitle, ReadFailed, StatusBadge } from "@/components/panels";
import { ReadinessSource } from "@/components/readiness-source";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Activity, Cpu, HeartPulse, ListChecks } from "lucide-react";
import { loadDesk, type Desk } from "@/lib/desk-data";
import { freshnessOf, type Freshness } from "@/lib/freshness";
import { usd } from "@/lib/format";
import type { SnapshotRow } from "@/lib/types";
import { apiFailingCodes, failingCodes } from "@/lib/health";
import { hero } from "@/lib/now-state";
import { killFileOf, label } from "@/lib/safety";
import { summarise } from "@/lib/readiness";
import { readReadinessDoc, type ReadinessRead } from "@/lib/reads";
import { serviceSource, sourceWords } from "@/lib/sources";
import { stampNow } from "@/lib/stamp";

export const dynamic = "force-dynamic";
export const metadata = { title: "Today" };

const FIRST = "options_clone";

/** Waits for no read: the reads are started and, after a short head start, the frame is returned; each pane arrives with its own answer (components/pane.tsx). */
export default async function TodayPage() {
  const desk = loadDesk();
  const ready = readReadinessDoc();
  const lists = controlLists(desk);
  await headStart(desk, ready, lists);
  return (
    <>
      <PageTitle title="Today" />
      <Late name="Control state">
        <When p={desk}>{(d) => (!d.control.ok ? <ReadFailed what="Control state" r={d.control} /> : null)}</When>
      </Late>
      <Safety desk={desk} />

      {/* Each data panel is drawn on its own: one that is slow or throws says so in its place, and the safety card and the controls stay. */}
      <Pane name="Options Clone">
        <When p={desk}>{(d) => <FirstEngine d={d} />}</When>
      </Pane>
      <Pane name="Other engines">
        <When p={desk}>{(d) => <OtherEngines d={d} />}</When>
      </Pane>
      <div className="grid gap-4 lg:grid-cols-2">
        <Pane name="Desk health">
          <When p={desk}>{(d) => <DeskHealth d={d} />}</When>
        </Pane>
        <Pane name="Readiness">
          <When p={ready}>{(r) => <ReadinessCard ready={r} />}</When>
        </Pane>
      </div>

      {/* Always drawn, and at once: a kill must not depend on a read that is slow or has just failed. */}
      <Controls lists={lists} />
    </>
  );
}

function FirstEngine({ d }: { d: Desk }) {
  const r = d.snapshots[FIRST];
  const snap = r && r.ok ? (r.data.rows[0] ?? null) : null;
  const h = hero({ snapshot: snap, kill: killFileOf(d.control.ok ? d.control.data : null, FIRST), market: d.market });
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  return (
    <Card aria-labelledby="clone-h" data-testid="today-options">
      <CardTitle id="clone-h" icon={Activity}>Options Clone, the first live engine</CardTitle>
      <p className="mt-3 flex flex-wrap items-center gap-2">
        <Sourced f={f} stamp={stampNow()}>
          <Badge tone={h.tone} unknown={!snap} size="md">{h.word}</Badge>
        </Sourced>
        <FreshBadge f={f} />
      </p>
      <p className="mt-2 text-base">
        <Sourced f={f} stamp={stampNow()}>
          <span>{h.line}</span>
        </Sourced>
      </p>
      <EngineFigures snap={snap} f={f} />
      <p className="mt-3 text-sm">
        <Link href="/options" className="text-primary underline">Open the Options desk<PendingMark /></Link>
      </p>
    </Card>
  );
}

/**
 * The engine's four figures, each from its newest snapshot and nothing else: the budget, its positions and how many
 * are protected at the broker, its working orders and its latches. They go late with the snapshot (`SourcedBlock`);
 * with no snapshot they say "Not known", never a zero.
 */
function EngineFigures({ snap, f }: { snap: SnapshotRow | null; f: Freshness }) {
  const st = snap?.state;
  const unprotected = st ? st.positions.filter((p) => !p.protected_at_broker).length : 0;
  return (
    <SourcedBlock f={snap ? f : null} stamp={stampNow()} className="mt-3">
      <div data-testid="today-figures" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat
          label="Budget used"
          value={st ? usd(st.used_usd) : "Not known"}
          meter={st ? { value: st.budget_usd > 0 ? st.used_usd : null, max: st.budget_usd, text: st.budget_usd > 0 ? `of ${usd(st.budget_usd)}` : "No budget set" } : undefined}
        />
        <Stat
          label="Positions"
          value={st ? String(st.positions.length) : "Not known"}
          sub={!st ? undefined : st.positions.length === 0 ? "None open" : unprotected === 0 ? "All protected at broker" : <span className="text-bad font-semibold">{unprotected} not protected</span>}
        />
        <Stat label="Working orders" value={st ? String(st.working_orders.length) : "Not known"} sub={st ? (st.working_orders.length === 0 ? "None working" : "At the broker now") : undefined} />
        <Stat
          label="Latches"
          value={st ? String(st.latches.length) : "Not known"}
          sub={!st ? undefined : st.latches.length === 0 ? "None set" : <span className="text-bad font-semibold">{st.latches.join(", ")}</span>}
        />
      </div>
    </SourcedBlock>
  );
}

/**
 * Every other engine on one line: whether it holds a position, and whether each one is protected at the broker, from
 * that engine's own newest snapshot. The safety card judges switches only, so a position with no stop at the broker
 * would otherwise not be on this page at all. A failed read or a missing snapshot says "Not known", never "none".
 */
function OtherEngines({ d }: { d: Desk }) {
  const others = d.engines.filter((e) => e !== FIRST);
  if (others.length === 0) return null;
  return (
    <Card aria-labelledby="others-h" data-testid="today-engines">
      <CardTitle id="others-h" icon={Cpu}>Other engines</CardTitle>
      <ul className="mt-3 space-y-2">
        {others.map((e) => {
          const r = d.snapshots[e];
          const snap = r && r.ok ? (r.data.rows[0] ?? null) : null;
          const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
          const st = snap?.state;
          const open = st ? st.positions.length : 0;
          const bare = st ? st.positions.filter((p) => !p.protected_at_broker).length : 0;
          return (
            <li key={e} data-testid={`today-engine-${e}`}>
              <SourcedBlock f={snap ? f : null} stamp={stampNow()}>
                <div className="bg-inset border-border rounded-card flex flex-wrap items-center gap-x-3 gap-y-2 border p-3">
                  <span className="min-w-32 font-semibold">{label(e)}</span>
                  {!st ? (
                    <Badge tone="warn" unknown>Not known</Badge>
                  ) : open === 0 ? (
                    <Badge tone="neutral">No position</Badge>
                  ) : bare === 0 ? (
                    <Badge tone="good">{open === 1 ? "1 position, protected at broker" : `${open} positions, all protected at broker`}</Badge>
                  ) : (
                    <Badge tone="bad" size="md">{bare === 1 ? "1 position not protected at broker" : `${bare} positions not protected at broker`}</Badge>
                  )}
                  {st && st.latches.length > 0 ? <Badge tone="bad">Latched: {st.latches.join(", ")}</Badge> : null}
                  {st && st.working_orders.length > 0 ? <span className="text-muted-foreground text-sm">{st.working_orders.length} working {st.working_orders.length === 1 ? "order" : "orders"}</span> : null}
                  <span className="ml-auto"><FreshBadge f={f} /></span>
                </div>
              </SourcedBlock>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-sm">
        <Link href="/live" className="text-primary underline">Positions and orders on Live<PendingMark /></Link>
      </p>
    </Card>
  );
}

function DeskHealth({ d }: { d: Desk }) {
  const notOk = d.health.ok ? d.health.data.services.filter((s) => s.status !== "ok") : [];
  const apiBad = d.health.ok ? apiFailingCodes(d.health.data.api) : [];
  return (
    <Card aria-labelledby="health-h">
      <CardTitle id="health-h" icon={HeartPulse}>Desk health</CardTitle>
      {d.health.ok ? (
        <>
          <p className="mt-2 text-sm">
            <StatusBadge s={d.health.data.status} /> <span className="text-muted-foreground">Worst of every app and the api&apos;s own checks. Detail on Operations.</span>
          </p>
          {/* Every app on one line each, its own word beside its name: which part of the desk is unwell, at a glance. */}
          <ul aria-label="Each app" data-testid="health-apps" className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {d.health.data.services.map((s) => (
              <li key={s.service} className="border-border bg-inset rounded-chip flex items-center justify-between gap-2 border py-1 pr-1 pl-2 text-xs">
                <span className="truncate font-mono">{s.service}</span>
                <StatusBadge s={s.status} />
              </li>
            ))}
          </ul>
          {notOk.length > 0 || apiBad.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm" data-testid="health-reasons">
              {apiBad.length > 0 ? (
                <li key="api">
                  <strong>api</strong>: {d.health.ok && d.health.data.api.status === "down" ? "down" : "degraded"} ({apiBad.join(", ")}).
                </li>
              ) : null}
              {notOk.map((s) => {
                const src = serviceSource(s.service);
                return (
                  <li key={s.service}>
                    <strong>{s.service}</strong>:{" "}
                    {s.code === "NEVER_REPORTED" ? "has never reported." : <>{s.status === "down" ? "down" : "degraded"}{failingCodes(s).length ? ` (${failingCodes(s).join(", ")})` : ""}, last heard <Age ageS={s.age_s} />.</>}
                    {src && s.code === "NEVER_REPORTED" ? <span className="text-muted-foreground"> {sourceWords(src)}</span> : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </>
      ) : (
        <div className="mt-2">
          <ReadFailed what="Health" r={d.health} />
        </div>
      )}
    </Card>
  );
}

function ReadinessCard({ ready }: { ready: ReadinessRead }) {
  const sum = ready.doc ? summarise(ready.doc) : null;
  return (
    <Card aria-labelledby="ready-h" data-testid="today-readiness">
      <CardTitle id="ready-h" icon={ListChecks}>Readiness for the first arming</CardTitle>
      {ready.doc && sum ? (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-start">
            <Stat
              label="Checklist"
              value={`${sum.done} of ${sum.total}`}
              meter={{ value: sum.done, max: sum.total, text: `${sum.done} of ${sum.total} items done`, tone: sum.done === sum.total ? "good" : "warn" }}
            />
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {sum.current ? <span>Current phase: <strong>{sum.current.id} {sum.current.name}</strong>.</span> : null}
              <Link href="/readiness" className="text-primary underline">Checklist and next actions<PendingMark /></Link>
            </p>
          </div>
          {/* The count above is the api's only when this line says so: the committed copy is named as such. */}
          <ReadinessSource doc={ready.doc} source={ready.source} apiReason={ready.apiReason} readAtMs={ready.readAtMs} testId="today-readiness-source" className="text-muted-foreground mt-1 text-xs" />
        </>
      ) : (
        <p className="mt-2 text-sm"><Link href="/readiness" className="text-primary underline">Readiness<PendingMark /></Link>: the checklist could not be read.</p>
      )}
    </Card>
  );
}
