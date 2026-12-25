import { NotReported, PageTitle, ReadFailed, StatusBadge } from "@/components/panels";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { words } from "@/lib/format";
import { allClear, checkReading, checksTally, serviceDoubt, unlistedChecks, type CheckReading } from "@/lib/health";
import { readHealth } from "@/lib/reads";
import { serviceSource, sourceWords, SOURCES } from "@/lib/sources";
import type { HealthService } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Host" };

// The checks each service always sends, by name and in words (market-data's service health, execution's health_doc).
// Any other check a heartbeat carries (market-data's recording_window and route_*, sent only while they fail, or a
// check added later) is still counted and, when it is not OK, drawn by its own name (rule 7).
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
      { name: "tape_encoders", label: "Tape encoders" },
      // The tape's buffer reached half its bound: degraded TAPE_HEADROOM_LOW until it is back under a tenth (market-data #56).
      { name: "tape_headroom", label: "Tape headroom" },
    ],
  },
  {
    service: "execution",
    checks: [
      { name: "journal", label: "Journal" },
      { name: "broker_view", label: "Broker view" },
      { name: "reconcile", label: "Live account check" },
      { name: "stream", label: "Trade updates stream" },
      { name: "lease", label: "Account lease" },
      { name: "calendar", label: "Calendar" },
      // Today's calendar fetch: degraded CALENDAR_STALE while the calendar held was not fetched on today's New York day,
      // so execution arms nothing (execution #45).
      { name: "calendar_fresh", label: "Calendar fetched today" },
      { name: "broker_clock", label: "Broker clock" },
      // Entries stay off while a page may not reach the owner (PAGER_UNAVAILABLE, PAGE_LOST).
      { name: "pager", label: "Pager" },
    ],
  },
];

function CheckTile({ service, name, label, found }: { service: string; name: string; label: string; found: CheckReading }) {
  return (
    <li className="bg-inset border-border rounded-card flex flex-wrap items-center justify-between gap-2 border p-2 text-sm" data-testid={`check-${service}-${name}`}>
      <span>{label}</span>
      {found.kind === "sent" ? (
        <span className="flex items-center gap-2">
          <StatusBadge s={found.status} />
          {found.code ? <span className="text-muted-foreground text-xs">{words(found.code)}</span> : null}
        </span>
      ) : found.kind === "unknown" ? (
        // The service itself is not ok: what it last said for this check is not current, so never OK (rule 7).
        <span className="flex flex-wrap items-center gap-2" data-check="unknown">
          <Badge tone="warn" unknown>{found.words}</Badge>
          <span className="text-muted-foreground text-xs">last said {found.last.status === "ok" ? "OK" : found.last.status}{found.last.code ? `, ${words(found.last.code)}` : ""}</span>
        </span>
      ) : (
        // Not sent (a heartbeat from before the check existed): an icon and the words, never OK (rule 7).
        <Badge tone="neutral" unknown>Not reported</Badge>
      )}
    </li>
  );
}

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
    {svc.code !== "NEVER_REPORTED" && serviceDoubt(svc) !== null ? (
      <p className="text-warn mt-1 text-sm" data-testid={`doubt-${spec.service}`}>
        {spec.service} is {serviceDoubt(svc)}, so none of the checks it last sent is known to hold now.
      </p>
    ) : null}
    <ChecksSummary svc={svc} spec={spec} />
    <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {spec.checks.map((c) => (
        <CheckTile key={c.name} service={spec.service} name={c.name} label={c.label} found={checkReading(svc, c.name)} />
      ))}
      {/* Checks Host has no line for, that do not read OK: by their own name, with icon, word and code. */}
      {unlistedChecks(svc, spec.checks.map((c) => c.name)).map(({ name, reading }) => (
        <CheckTile key={name} service={spec.service} name={name} label={words(name)} found={reading} />
      ))}
    </ul>
    </>
  );
}

/**
 * How many of a service's checks read OK, as a figure with a meter. A check the service does not send counts against
 * it (it is not known to be OK), and so does every check of a service that is itself not ok: each count is said in
 * words beside the figure.
 */
function ChecksSummary({ svc, spec }: { svc: HealthService; spec: (typeof WANTED)[number] }) {
  const named = spec.checks.map((c) => c.name);
  const { ok, unknown, missing, total } = checksTally(svc, named);
  const clear = allClear(svc, named);
  const notes = [
    // The service's own status, whenever it is not ok and its heartbeat is current (a heartbeat that is not current has
    // its own note below): never drawn all green (rule 7).
    svc.status !== "ok" && serviceDoubt(svc) === null ? `${spec.service} says it is ${svc.status}${svc.code ? ` (${words(svc.code)})` : ""}${ok === total ? ", though every check it sent reads OK" : ""}.` : null,
    unknown > 0 ? `${unknown} not known: the service is ${serviceDoubt(svc)}.` : null,
    missing > 0 ? `${missing} not reported, so not known to be OK.` : null,
  ].filter((x): x is string => x !== null);
  return (
    <Stat
      className="mt-2 sm:max-w-sm"
      testId={`checks-${spec.service}`}
      label="Checks that read OK"
      value={`${ok} of ${total}`}
      sub={notes.length > 0 ? notes.join(" ") : undefined}
      meter={{ value: ok, max: total, text: `${ok} of ${total} checks read OK`, tone: clear ? "good" : "warn" }}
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
