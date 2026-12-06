import Link from "next/link";
import { ControlBar } from "@/components/client/control-bar";
import { FreshBadge, PageTitle, ReadFailed, SafetyPanel, StatusBadge } from "@/components/panels";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { deliveryList, loadDesk } from "@/lib/desk-data";
import { describeAge, freshnessOf } from "@/lib/freshness";
import { hero } from "@/lib/now-state";
import { summarise } from "@/lib/readiness";
import { readReadinessDoc } from "@/lib/reads";
import { accountsOf, deskSafety } from "@/lib/safety-input";
import { serviceSource, sourceWords } from "@/lib/sources";

export const dynamic = "force-dynamic";
export const metadata = { title: "Today" };

const FIRST = "options_clone";

export default async function TodayPage() {
  const [d, ready] = await Promise.all([loadDesk(), readReadinessDoc()]);
  const view = deskSafety(d);
  const r = d.snapshots[FIRST];
  const snap = r && r.ok ? (r.data.rows[0] ?? null) : null;
  const ef = d.control.ok ? d.control.data.kill.engines[FIRST] : undefined;
  const h = hero({
    snapshot: snap,
    killRoot: d.control.ok ? d.control.data.kill.root.state !== null || d.control.data.kill.root.unreadable : null,
    killEngine: ef ? ef.state !== null || ef.unreadable : null,
  });
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  const notOk = d.health.ok ? d.health.data.services.filter((s) => s.status !== "ok") : [];
  const sum = ready.doc ? summarise(ready.doc) : null;
  return (
    <>
      <PageTitle title="Today" />
      {!d.control.ok ? <ReadFailed what="Control state" r={d.control} /> : null}
      <SafetyPanel view={view} />

      <Card aria-labelledby="clone-h" data-testid="today-options">
        <CardTitle id="clone-h">Options Clone, the first live engine</CardTitle>
        <p className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={h.tone} unknown={!snap}>{h.word}</Badge>
          <FreshBadge f={f} />
          <span className="text-sm">{h.line}</span>
        </p>
        <p className="mt-2 text-sm">
          <Link href="/options" className="text-primary underline">Open the Options desk</Link>
        </p>
      </Card>

      <Card aria-labelledby="health-h">
        <CardTitle id="health-h">Desk health</CardTitle>
        {d.health.ok ? (
          <>
            <p className="mt-2 text-sm">
              <StatusBadge s={d.health.data.status} /> <span className="text-muted-foreground">Worst of every app and the api&apos;s own checks. Detail on Operations.</span>
            </p>
            {notOk.length > 0 ? (
              <ul className="mt-2 space-y-1 text-sm" data-testid="health-reasons">
                {notOk.map((s) => {
                  const src = serviceSource(s.service);
                  return (
                    <li key={s.service}>
                      <strong>{s.service}</strong>:{" "}
                      {s.code === "NEVER_REPORTED" ? "has never reported." : `${s.status === "down" ? "down" : "degraded"}${s.code ? ` (${s.code})` : ""}, last heard ${describeAge(s.age_s)}.`}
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

      <Card aria-labelledby="ready-h" data-testid="today-readiness">
        <CardTitle id="ready-h">Readiness for the first arming</CardTitle>
        {sum ? (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={sum.done === sum.total ? "good" : "warn"}>{sum.done} of {sum.total} items done</Badge>
            {sum.current ? <span>Current phase: {sum.current.id} {sum.current.name}.</span> : null}
            <Link href="/readiness" className="text-primary underline">Checklist and next actions</Link>
          </p>
        ) : (
          <p className="mt-2 text-sm"><Link href="/readiness" className="text-primary underline">Readiness</Link>: the checklist could not be read.</p>
        )}
      </Card>

      {/* Always drawn: a kill must not depend on a read that has just failed. */}
      <ControlBar accounts={accountsOf(d)} engines={d.engines} deliveries={await deliveryList()} />
    </>
  );
}
