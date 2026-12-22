import Link from "next/link";
import { PendingMark } from "@/components/client/pending-mark";
import { Sourced, SourcedBlock } from "@/components/client/ages";
import { controlLists, Controls, headStart, Late, Pane, Safety, When } from "@/components/pane";
import { Age, FreshBadge, PageTitle, ReadFailed, StatusBadge } from "@/components/panels";
import { ReadinessSource } from "@/components/readiness-source";
import { AccountHeroes } from "@/components/account-heroes";
import { accountLine, accountRows } from "@/lib/snapshot-rows";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Activity, Cpu, HeartPulse, ListChecks } from "lucide-react";
import { usd } from "@/lib/format";
import { loadDesk, type Desk } from "@/lib/desk-data";
import type { SnapshotRow } from "@/lib/types";
import { freshnessOf, isStale } from "@/lib/freshness";
import { apiFailingCodes, apiShownStatus, failingCodes, overallShownStatus, shownStatus } from "@/lib/health";
import { protectionOf } from "@/lib/now-state";
import { killFileOf, label } from "@/lib/safety";
import { summarise } from "@/lib/readiness";
import { readReadinessDoc, type ReadinessRead } from "@/lib/reads";
import { isNoneYet, serviceSource, snapshotSource, sourceWords } from "@/lib/sources";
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
  // One line per account: a second account's position or kill is said, never only the first row's.
  const r = d.snapshots[FIRST];
  const acc = accountRows(r);
  // A read that failed is not "no snapshot yet": the api was not heard, and that is what is said (rule 7).
  const failed = r && !r.ok && !isNoneYet(r) ? r : null;
  return (
    <Card aria-labelledby="clone-h" data-testid="today-options">
      <CardTitle id="clone-h" icon={Activity}>Options Clone, the first live engine</CardTitle>
      {failed ? <div className="mt-2"><ReadFailed what="Options Clone snapshot" r={failed} source={snapshotSource(FIRST)} /></div> : <AccountHeroes engine={FIRST} acc={acc} kill={killFileOf(d.control.ok ? d.control.data : null, FIRST)} market={d.market} fresh />}
      {/* The figures of each account; with no row at all, one block of "Not known". Skipped rows are said above. */}
      {acc.rows.length > 0 ? acc.rows.map((snap) => <EngineFigures key={snap.account_ref} name={acc.rows.length > 1 ? accountLine(FIRST, snap, acc.rows) : null} snap={snap} />) : acc.skipped > 0 ? null : <EngineFigures name={null} snap={null} />}
      <p className="mt-3 text-sm">
        <Link href="/options" className="text-primary underline">Open the Options desk<PendingMark /></Link>
      </p>
    </Card>
  );
}

/**
 * One account's four figures, from its own newest snapshot row and nothing else: the budget used, its positions and
 * whether each is protected at the broker, its working orders and its latches. They go late with the row
 * (`SourcedBlock`), and a late row never says "all protected": it says the last known reading, as that. With no row
 * they say "Not known", never a zero.
 */
function EngineFigures({ name, snap }: { name: string | null; snap: SnapshotRow | null }) {
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  const st = snap?.state;
  const bare = st ? st.positions.filter((p) => protectionOf(p) === "bare").length : 0;
  const noStopId = st ? st.positions.filter((p) => protectionOf(p) === "unconfirmed").length : 0;
  const positionsSub = !st ? undefined : st.positions.length === 0 ? (
    "None open"
  ) : bare > 0 || noStopId > 0 ? (
    <>
      {bare > 0 ? <span className="text-bad block font-semibold">{bare} not protected at broker</span> : null}
      {noStopId > 0 ? <span className="text-warn block font-semibold">{noStopId} not confirmed: no stop id</span> : null}
    </>
  ) : isStale(f) ? (
    "Last known: all protected at broker"
  ) : (
    "All protected at broker"
  );
  return (
    <SourcedBlock f={snap ? f : null} stamp={stampNow()} className="mt-3">
      {name ? <p className="mb-1.5 text-sm font-semibold">{name}</p> : null}
      <div data-testid="today-figures" data-account={snap?.account_ref} className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat
          label="Budget used"
          value={st ? usd(st.used_usd) : "Not known"}
          // A budget of zero is a cap the owner set, said in words: it has no share to draw, so it has no bar. On a row
          // that is not armed it is no cap at all: no budget is in force, and that is what is said.
          sub={st && !(st.budget_usd > 0) ? (st.armed ? `of a ${usd(st.budget_usd)} budget` : "No budget in force: execution reports this engine not armed") : undefined}
          meter={st && st.budget_usd > 0 ? { value: st.used_usd, max: st.budget_usd, text: `${usd(st.used_usd)} of ${usd(st.budget_usd)}` } : undefined}
        />
        <Stat label="Positions" value={st ? String(st.positions.length) : "Not known"} sub={positionsSub} />
        <Stat label="Working orders" value={st ? String(st.working_orders.length) : "Not known"} sub={st ? (st.working_orders.length === 0 ? "None working" : "At the broker") : undefined} />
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

// The word on a reason line, by the app's status as shown (its own and its checks', the worst).
const SHOWN_WORD = { down: "down", degraded: "degraded", unknown: "status unknown", ok: "a check is not OK" } as const;

function DeskHealth({ d }: { d: Desk }) {
  const notOk = d.health.ok ? d.health.data.services.filter((s) => shownStatus(s) !== "ok") : [];
  const apiBad = d.health.ok ? apiFailingCodes(d.health.data.api) : [];
  return (
    <Card aria-labelledby="health-h">
      <CardTitle id="health-h" icon={HeartPulse}>Desk health</CardTitle>
      {d.health.ok ? (
        <>
          <p className="mt-2 text-sm">
            <StatusBadge s={overallShownStatus(d.health.data)} /> <span className="text-muted-foreground">Worst of every app and the api&apos;s own checks. Detail on Operations.</span>
          </p>
          {/* Every app on one line each, its own word beside its name: which part of the desk is unwell, at a glance. */}
          <ul aria-label="Each app" data-testid="health-apps" className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {d.health.data.services.map((s) => (
              <li key={s.service} className="border-border bg-inset rounded-chip flex items-center justify-between gap-2 border py-1 pr-1 pl-2 text-xs">
                <span className="truncate font-mono">{s.service}</span>
                <StatusBadge s={shownStatus(s)} />
              </li>
            ))}
          </ul>
          {notOk.length > 0 || apiBad.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm" data-testid="health-reasons">
              {apiBad.length > 0 ? (
                <li key="api">
                  <strong>api</strong>: {d.health.ok ? SHOWN_WORD[apiShownStatus(d.health.data.api)] : "degraded"} ({apiBad.join(", ")}).
                </li>
              ) : null}
              {notOk.map((s) => {
                const src = serviceSource(s.service);
                return (
                  <li key={s.service}>
                    <strong>{s.service}</strong>:{" "}
                    {s.code === "NEVER_REPORTED" ? "has never reported." : <>{SHOWN_WORD[shownStatus(s)]}{failingCodes(s).length ? ` (${failingCodes(s).join(", ")})` : ""}, last heard <Age ageS={s.age_s} />.</>}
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
      <CardTitle id="ready-h" icon={ListChecks}>Readiness for the first live arming</CardTitle>
      {ready.doc && sum ? (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-start">
            <Stat
              label="Checklist"
              value={`${sum.done} of ${sum.total}`}
              sub="items done"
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
