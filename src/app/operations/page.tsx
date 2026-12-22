import { Age, NotReported, PageTitle, ReadFailed, Skipped, StatusBadge } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { apiFailingCodes, apiShownStatus, failingCodes, overallShownStatus, shownStatus } from "@/lib/health";
import { readAudit, readHealth, readReadiness } from "@/lib/reads";
import { nyTime } from "@/lib/ny";
import { SOURCES } from "@/lib/sources";

export const dynamic = "force-dynamic";
export const metadata = { title: "Operations" };

/** No failing check is named: "None" only beside a state that reads OK; beside any other state it is the service that has not said (rule 7). */
function noneNamed(shown: ReturnType<typeof shownStatus>): string {
  return shown === "ok" ? "None" : "Not named by the service";
}

function AppTile({ id, status, heard, version, failing }: { id: string; status: React.ReactNode; heard: React.ReactNode; version: string; failing: React.ReactNode }) {
  return (
    <li data-testid={`app-${id}`} className="bg-inset border-border rounded-card min-w-0 border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{id}</span>
        {status}
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Last heard</dt><dd>{heard}</dd>
        <dt className="text-muted-foreground">Version</dt><dd className="font-mono [overflow-wrap:anywhere]">{version}</dd>
        <dt className="text-muted-foreground">Failing check</dt><dd>{failing}</dd>
      </dl>
    </li>
  );
}

export default async function OperationsPage() {
  const [h, audit, ready] = await Promise.all([readHealth(), readAudit(30), readReadiness()]);
  return (
    <>
      <PageTitle title="Operations" />
      <Card aria-labelledby="apps-h">
        <CardTitle id="apps-h">Health per app</CardTitle>
        <p className="mt-1 text-sm" data-testid="api-ready">
          api readiness: <Badge tone={ready === "ready" ? "good" : ready === "not_ready" ? "bad" : "warn"} unknown={ready === "unknown"}>{ready === "ready" ? "Ready" : ready === "not_ready" ? "Not ready" : "Unknown"}</Badge>
        </p>
        {!h.ok ? (
          <div className="mt-2"><ReadFailed what="Health" r={h} /></div>
        ) : (
          <>
            <p className="mt-1 text-sm">Overall: <StatusBadge s={overallShownStatus(h.data)} /></p>
            {/* One tile per app: its state in word and icon first, then when it was last heard, its version and any failing check. */}
            <ul aria-label="Health per app and deploy versions" className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <AppTile id="api" status={<StatusBadge s={apiShownStatus(h.data.api)} />} heard="now" version={`contracts ${h.data.api.contracts_sha256.slice(0, 12)}`} failing={apiFailingCodes(h.data.api).join(", ") || noneNamed(apiShownStatus(h.data.api))} />
              {h.data.services.map((s) => (
                <AppTile
                  key={s.service}
                  id={s.service}
                  status={<StatusBadge s={shownStatus(s)} />}
                  heard={s.age_s === null ? <Badge tone="warn" unknown>Never reported</Badge> : <Age ageS={s.age_s} />}
                  version={s.version ?? "—"}
                  failing={s.code === "NEVER_REPORTED" ? <span>never reported{s.service === "execution" ? <span className="text-muted-foreground block text-xs">expected from {SOURCES.execution.phase}</span> : null}</span> : (failingCodes(s).join(", ") || noneNamed(shownStatus(s)))}
                />
              ))}
            </ul>
            <p className="text-muted-foreground mt-2 text-xs">Image digests are not in the api&apos;s health read: the version each app reports is shown, and the host&apos;s release notice carries the digest.</p>
          </>
        )}
      </Card>
      <Card aria-labelledby="audit-h">
        <CardTitle id="audit-h">Control audit log</CardTitle>
        {!audit.ok ? (
          <div className="mt-2"><ReadFailed what="Audit log" r={audit} /></div>
        ) : audit.data.rows.length === 0 ? (
          <div className="mt-2"><NotReported what="Audit log" why="No control action has been recorded." source={SOURCES.audit} /></div>
        ) : (
          <>
            <p className="mt-1 text-sm">Chain over this window: <Badge tone={audit.data.window_ok ? "good" : "bad"}>{audit.data.window_ok ? "Intact" : "Broken"}</Badge> · head entry {audit.data.head.seq}</p>
            <Skipped n={audit.data.skipped} />
            <ScrollBox label="Control audit log entries">
              <table className="w-full min-w-[34rem] text-left text-sm">
                <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Entry</th><th scope="col" className="p-2">Time (New York)</th><th scope="col" className="p-2">Action</th><th scope="col" className="p-2">By</th><th scope="col" className="p-2">Scope</th></tr></thead>
                <tbody>
                  {audit.data.rows.map((r) => (
                    <tr key={r.seq} className="border-border border-t"><td className="p-2 tabular-nums">{r.seq}</td><td className="p-2 font-mono text-xs">{nyTime(r.ts)}</td><td className="p-2">{r.action}</td><td className="p-2">{r.actor}</td><td className="p-2">{[r.account_ref, r.scope, r.engine].filter(Boolean).join(" · ") || "—"}</td></tr>
                  ))}
                </tbody>
              </table>
            </ScrollBox>
          </>
        )}
      </Card>
    </>
  );
}
