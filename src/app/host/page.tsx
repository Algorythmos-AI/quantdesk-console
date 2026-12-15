import { NotReported, PageTitle, ReadFailed, StatusBadge } from "@/components/panels";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { words } from "@/lib/format";
import { readHealth } from "@/lib/reads";
import { serviceSource, sourceWords, SOURCES } from "@/lib/sources";
import type { HealthService } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Host" };

// The checks each service's heartbeat is built from (market-data's service health, execution's health_doc).
const WANTED: { service: string; checks: { name: string; label: string }[] }[] = [
  {
    service: "market-data",
    checks: [
      { name: "entitlement", label: "Data entitlement" },
      { name: "stream_sip", label: "Stock stream (SIP)" },
      { name: "stream_opra", label: "Options stream (OPRA)" },
      { name: "halts", label: "Halt feed" },
      { name: "budget", label: "REST rate budget" },
      { name: "calendar", label: "Calendar" },
      { name: "tape", label: "Tape recorder" },
    ],
  },
  {
    service: "execution",
    checks: [
      { name: "journal", label: "Journal" },
      { name: "broker_view", label: "Broker view" },
      { name: "stream", label: "Trade updates stream" },
      { name: "lease", label: "Account lease" },
      { name: "calendar", label: "Calendar" },
    ],
  },
];

function Checks({ svc, spec }: { svc: HealthService | undefined; spec: (typeof WANTED)[number] }) {
  if (!svc) return <NotReported what={spec.service} why="This service has not reported." source={serviceSource(spec.service) ?? undefined} last={null} />;
  const src = serviceSource(spec.service);
  return (
    <>
    {svc.code === "NEVER_REPORTED" && src ? (
      <p className="text-muted-foreground mt-1 text-sm" data-testid={`never-${spec.service}`}>
        {spec.service} has never reported, so none of its checks is known. {sourceWords(src)}
      </p>
    ) : null}
    <ChecksSummary svc={svc} spec={spec} />
    <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {spec.checks.map((c) => {
        const found = svc.checks?.find((x) => x.name === c.name);
        return (
          <li key={c.name} className="bg-inset border-border rounded-card flex flex-wrap items-center justify-between gap-2 border p-2 text-sm" data-testid={`check-${spec.service}-${c.name}`}>
            <span>{c.label}</span>
            {found ? (
              <span className="flex items-center gap-2">
                <StatusBadge s={found.status} />
                {found.code ? <span className="text-muted-foreground text-xs">{words(found.code)}</span> : null}
              </span>
            ) : (
              <span className="text-muted-foreground text-xs">Not reported</span>
            )}
          </li>
        );
      })}
    </ul>
    </>
  );
}

/**
 * How many of a service's checks read OK, as a figure with a meter. A check the service does not send counts against
 * it (it is not known to be OK), and its count is said in words beside the figure.
 */
function ChecksSummary({ svc, spec }: { svc: HealthService; spec: (typeof WANTED)[number] }) {
  const found = spec.checks.map((c) => svc.checks?.find((x) => x.name === c.name));
  const ok = found.filter((f) => f?.status === "ok").length;
  const missing = found.filter((f) => !f).length;
  const total = spec.checks.length;
  return (
    <Stat
      className="mt-2 sm:max-w-sm"
      testId={`checks-${spec.service}`}
      label="Checks that read OK"
      value={`${ok} of ${total}`}
      sub={missing > 0 ? `${missing} not reported, so not known to be OK.` : undefined}
      meter={{ value: ok, max: total, text: `${ok} of ${total} checks read OK`, tone: ok === total ? "good" : "warn" }}
    />
  );
}

export default async function HostPage() {
  const h = await readHealth();
  return (
    <>
      <PageTitle title="Host and data" />
      <p className="text-muted-foreground text-sm">What market-data and execution say about themselves. A check a service does not send reads &quot;Not reported&quot;, never OK.</p>
      {!h.ok ? <ReadFailed what="Host health" r={h} source={SOURCES["market-data"]} /> : null}
      {h.ok
        ? WANTED.map((spec) => {
            const svc = h.data.services.find((s) => s.service === spec.service);
            return (
              <Card key={spec.service} aria-labelledby={`host-${spec.service}`}>
                <CardTitle id={`host-${spec.service}`}>{spec.service}</CardTitle>
                <Checks svc={svc} spec={spec} />
              </Card>
            );
          })
        : null}
      <NotReported what="Clock skew" why="No service reports it as a check yet; the plan pages on skew over 100 ms from the host's own monitor." />
    </>
  );
}
