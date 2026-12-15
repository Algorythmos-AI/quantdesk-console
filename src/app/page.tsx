import Link from "next/link";
import { PendingMark } from "@/components/client/pending-mark";
import { Sourced, SourcedBlock } from "@/components/client/ages";
import { controlLists, Controls, headStart, Late, Pane, Safety, When } from "@/components/pane";
import { Age, FreshBadge, PageTitle, ReadFailed, StatusBadge } from "@/components/panels";
import { ReadinessSource } from "@/components/readiness-source";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Cpu } from "lucide-react";
import { loadDesk, type Desk } from "@/lib/desk-data";
import type { SnapshotRow } from "@/lib/types";
import { freshnessOf, isStale } from "@/lib/freshness";
import { apiFailingCodes, failingCodes } from "@/lib/health";
import { hero, protectionOf } from "@/lib/now-state";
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
      <Pane name="Desk health">
        <When p={desk}>{(d) => <DeskHealth d={d} />}</When>
      </Pane>
      <Pane name="Readiness">
        <When p={ready}>{(r) => <ReadinessCard ready={r} />}</When>
      </Pane>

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
      <CardTitle id="clone-h">Options Clone, the first live engine</CardTitle>
      <p className="mt-2 flex flex-wrap items-center gap-2">
        <Sourced f={f} stamp={stampNow()}>
          <Badge tone={h.tone} unknown={!snap}>{h.word}</Badge>
        </Sourced>
        <FreshBadge f={f} />
        <Sourced f={f} stamp={stampNow()}>
          <span className="text-sm">{h.line}</span>
        </Sourced>
      </p>
      <p className="mt-2 text-sm">
        <Link href="/options" className="text-primary underline">Open the Options desk<PendingMark /></Link>
      </p>
    </Card>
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
          // One row per account: each is said, so a position held on a second account is never left off the page.
          const rows: (SnapshotRow | null)[] = r && r.ok && r.data.rows.length > 0 ? r.data.rows : [null];
          return (
            <li key={e} data-testid={`today-engine-${e}`} className="space-y-2">
              {rows.map((snap, i) => (
                <EngineLine key={snap?.account_ref ?? i} name={rows.length > 1 && snap ? `${label(e)} · ${snap.account_ref}` : label(e)} snap={snap} />
              ))}
              {/* A row that could not be read may be an account holding a position: said as not known, never left out. */}
              {r && r.ok && r.data.skipped > 0 && r.data.rows.length > 0 ? (
                <p data-testid={`today-engine-skipped-${e}`} className="border-warn/70 bg-warn-bg/30 rounded-card flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm">
                  <Badge tone="warn" unknown>Not known</Badge>
                  <span>
                    {r.data.skipped === 1 ? "1 more account row" : `${r.data.skipped} more account rows`} of {label(e)} could not be read: whether {r.data.skipped === 1 ? "it holds" : "they hold"} a position, and whether it is protected, is not known.
                  </span>
                </p>
              ) : null}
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

/** One engine on one account, from that account's newest snapshot row; null when there is none to read. */
function EngineLine({ name, snap }: { name: string; snap: SnapshotRow | null }) {
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  const st = snap?.state;
  const open = st ? st.positions.length : 0;
  const bare = st ? st.positions.filter((p) => protectionOf(p) === "bare").length : 0;
  const noStopId = st ? st.positions.filter((p) => protectionOf(p) === "unconfirmed").length : 0;
  const protectedWords = open === 1 ? "1 position, protected at broker" : `${open} positions, all protected at broker`;
  return (
    <SourcedBlock f={snap ? f : null} stamp={stampNow()}>
      <div data-account={snap?.account_ref} className="bg-inset border-border rounded-card flex flex-wrap items-center gap-x-3 gap-y-2 border p-3">
        <span className="min-w-32 font-semibold">{name}</span>
        {!st ? (
          <Badge tone="warn" unknown>Not known</Badge>
        ) : open === 0 ? (
          <Badge tone="neutral">No position</Badge>
        ) : bare > 0 || noStopId > 0 ? (
          // Each reading that is not "protected" is said with its own count: one never hides the other.
          <>
            {bare > 0 ? <Badge tone="bad" size="md">{bare === 1 ? "1 position not protected at broker" : `${bare} positions not protected at broker`}</Badge> : null}
            {noStopId > 0 ? <Badge tone="warn" unknown size="md">{noStopId === 1 ? "1 position, protection not confirmed: no stop id" : `${noStopId} positions, protection not confirmed: no stop id`}</Badge> : null}
          </>
        ) : isStale(f) ? (
          // Never "protected" from a snapshot that is late or of unknown age: the last known reading, said as that.
          <Badge tone="warn" unknown>Last known: {protectedWords}</Badge>
        ) : (
          <Sourced f={f} stamp={stampNow()}>
            <Badge tone="good">{protectedWords}</Badge>
          </Sourced>
        )}
        {st && st.latches.length > 0 ? <Badge tone="bad">Latched: {st.latches.join(", ")}</Badge> : null}
        {st && st.working_orders.length > 0 ? <span className="text-muted-foreground text-sm">{st.working_orders.length} working {st.working_orders.length === 1 ? "order" : "orders"}</span> : null}
        <span className="ml-auto"><FreshBadge f={f} /></span>
      </div>
    </SourcedBlock>
  );
}

function DeskHealth({ d }: { d: Desk }) {
  const notOk = d.health.ok ? d.health.data.services.filter((s) => s.status !== "ok") : [];
  const apiBad = d.health.ok ? apiFailingCodes(d.health.data.api) : [];
  return (
    <Card aria-labelledby="health-h">
      <CardTitle id="health-h">Desk health</CardTitle>
      {d.health.ok ? (
        <>
          <p className="mt-2 text-sm">
            <StatusBadge s={d.health.data.status} /> <span className="text-muted-foreground">Worst of every app and the api&apos;s own checks. Detail on Operations.</span>
          </p>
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
      <CardTitle id="ready-h">Readiness for the first arming</CardTitle>
      {ready.doc && sum ? (
        <>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={sum.done === sum.total ? "good" : "warn"}>{sum.done} of {sum.total} items done</Badge>
            {sum.current ? <span>Current phase: {sum.current.id} {sum.current.name}.</span> : null}
            <Link href="/readiness" className="text-primary underline">Checklist and next actions<PendingMark /></Link>
          </p>
          {/* The count above is the api's only when this line says so: the committed copy is named as such. */}
          <ReadinessSource doc={ready.doc} source={ready.source} apiReason={ready.apiReason} readAtMs={ready.readAtMs} testId="today-readiness-source" className="text-muted-foreground mt-1 text-xs" />
        </>
      ) : (
        <p className="mt-2 text-sm"><Link href="/readiness" className="text-primary underline">Readiness<PendingMark /></Link>: the checklist could not be read.</p>
      )}
    </Card>
  );
}
