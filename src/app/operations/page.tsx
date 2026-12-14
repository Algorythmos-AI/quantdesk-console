import { Age, NotReported, PageTitle, ReadFailed, Skipped, StatusBadge } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { apiFailingCodes, failingCodes } from "@/lib/health";
import { readAudit, readHealth, readReadiness } from "@/lib/reads";
import { nyTime } from "@/lib/ny";
import { SOURCES } from "@/lib/sources";

export const dynamic = "force-dynamic";
export const metadata = { title: "Operations" };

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
            <p className="mt-1 text-sm">Overall: <StatusBadge s={h.data.status} /></p>
            <ScrollBox label="Health per app and deploy versions">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">App</th><th scope="col" className="p-2">State</th><th scope="col" className="p-2">Last heard</th><th scope="col" className="p-2">Deployed version</th><th scope="col" className="p-2">Failing check</th></tr></thead>
                <tbody>
                  <tr className="border-border border-t" data-testid="app-api"><th scope="row" className="p-2 font-normal">api</th><td className="p-2"><StatusBadge s={h.data.api.status} /></td><td className="p-2">now</td><td className="p-2 font-mono text-xs">contracts {h.data.api.contracts_sha256.slice(0, 12)}</td><td className="p-2">{apiFailingCodes(h.data.api).join(", ") || "—"}</td></tr>
                  {h.data.services.map((s) => (
                    <tr key={s.service} className="border-border border-t" data-testid={`app-${s.service}`}>
                      <th scope="row" className="p-2 font-normal">{s.service}</th>
                      <td className="p-2"><StatusBadge s={s.status} /></td>
                      <td className="p-2">{s.age_s === null ? <Badge tone="warn" unknown>Never reported</Badge> : <Age ageS={s.age_s} />}</td>
                      <td className="p-2 font-mono text-xs">{s.version ?? "—"}</td>
                      <td className="p-2">{s.code === "NEVER_REPORTED" ? <span>never reported{s.service === "execution" ? <span className="text-muted-foreground block text-xs">expected from {SOURCES.execution.phase}</span> : null}</span> : (failingCodes(s).join(", ") || "—")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollBox>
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
