import { NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { ReadinessSource } from "@/components/readiness-source";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { cn } from "@/lib/utils";
import { ListChecks } from "lucide-react";
import { usd } from "@/lib/format";
import { summarise, type PhaseStatus, type ReadinessDoc } from "@/lib/readiness";
import { readReadinessDoc } from "@/lib/reads";
import { label, type Tone } from "@/lib/safety";

export const dynamic = "force-dynamic";
export const metadata = { title: "Readiness" };

const PHASE: Record<PhaseStatus, { word: string; tone: Tone }> = {
  done: { word: "Done", tone: "good" },
  in_progress: { word: "In progress", tone: "info" },
  not_started: { word: "Not started", tone: "neutral" },
  next_phase: { word: "Next phase", tone: "neutral" },
};

/**
 * The phases as a stepper, in order: each with its word and icon (never colour alone), the current one marked as the
 * step the desk is on. Wraps on a phone; the table below keeps every phase's owner, next action and evidence.
 */
function PhaseStepper({ phases, current }: { phases: ReadinessDoc["phases"]; current: string | null }) {
  return (
    <ol aria-label="Phases, in order" data-testid="phase-stepper" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
      {phases.map((p) => {
        const on = p.id === current;
        return (
          <li key={p.id} aria-current={on ? "step" : undefined} className={cn("bg-inset border-border rounded-card min-w-0 border p-2", on && "border-info ring-info/40 ring-2")}>
            <p className="font-mono text-sm font-semibold">{p.id}</p>
            <p className="truncate text-xs" title={p.name}>{p.name}</p>
            <Badge className="mt-1" tone={PHASE[p.status].tone}>{PHASE[p.status].word}</Badge>
          </li>
        );
      })}
    </ol>
  );
}

export default async function ReadinessPage() {
  const { doc, source, apiReason, readAtMs } = await readReadinessDoc();
  return (
    <>
      <PageTitle title="Readiness" />
      <p className="text-muted-foreground text-sm">
        The plan&apos;s live-readiness checklist and phase status. Every item must be true before the first arming on the live account; only the owner ticks an item, arms or sets a limit. &quot;Partly shown&quot; means evidence exists but the item is not met or not ticked.
      </p>
      {!doc ? (
        apiReason ? (
          // The api's copy could not be used and the committed copy does not stand in: a 404 without the NO_READINESS
          // code (a proxy or a wrong route may be in the way), or another failure met by a committed copy that does not fit.
          <ReadFailed what="Readiness checklist" r={{ ok: false, reason: apiReason }} />
        ) : (
          <NotReported what="Readiness checklist" why="Neither the api nor the console's committed copy has a checklist that fits its shape." />
        )
      ) : (
        <>
          <ReadinessSource doc={doc} source={source} apiReason={apiReason} readAtMs={readAtMs} />
          {(() => {
            const s = summarise(doc);
            return (
              <Card aria-labelledby="sum-h" data-testid="readiness-summary">
                <CardTitle id="sum-h" icon={ListChecks}>Where the desk stands</CardTitle>
                <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-start">
                  <Stat label="Checklist" value={`${s.done} of ${s.total}`} meter={{ value: s.done, max: s.total, text: `${s.done} of ${s.total} items done`, tone: s.done === s.total ? "good" : "warn" }} />
                  <p className="text-sm">
                    {s.current ? <span>Current phase: <strong>{s.current.id} {s.current.name}</strong>. Next: {s.current.next}</span> : <span>Every phase before go-live is done.</span>}
                  </p>
                </div>
                <PhaseStepper phases={doc.phases} current={s.current?.id ?? null} />
                <p className="text-muted-foreground mt-1 text-xs">
                  {doc.firstEngine ? `First live engine: ${label(doc.firstEngine)}. ` : ""}
                  {doc.capitalUsd !== null ? `Planned starting capital on the live account: ${usd(doc.capitalUsd)}. ` : ""}The live account is not armed until every item is done.
                </p>
              </Card>
            );
          })()}
          <Card aria-labelledby="phases-h" data-testid="phases">
            <CardTitle id="phases-h">Phases</CardTitle>
            <ScrollBox label="Phase table">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Phase</th><th scope="col" className="p-2">State</th><th scope="col" className="p-2">Owner</th><th scope="col" className="p-2">Next action</th><th scope="col" className="p-2">Evidence</th></tr></thead>
                <tbody>
                  {doc.phases.map((p) => (
                    <tr key={p.id} className="border-border border-t" data-testid={`phase-${p.id}`}>
                      <th scope="row" className="p-2 font-medium whitespace-nowrap">{p.id} {p.name}</th>
                      <td className="p-2"><Badge tone={PHASE[p.status].tone}>{PHASE[p.status].word}</Badge>{p.date ? <span className="text-muted-foreground block text-xs">{p.date}</span> : null}</td>
                      <td className="p-2">{p.owner}</td>
                      <td className="p-2">{p.next}</td>
                      <td className="text-muted-foreground p-2 text-xs">{p.evidence ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollBox>
          </Card>
          <Card aria-labelledby="list-h" data-testid="checklist">
            <CardTitle id="list-h">Before the first arming on the live account</CardTitle>
            <ul className="mt-2 space-y-3">
              {doc.checklist.map((c) => (
                <li key={c.id} className="border-border rounded-md border p-3" data-testid={`item-${c.id}`}>
                  <p className="flex flex-wrap items-start gap-2 text-sm">
                    <Badge tone={c.status === "done" ? "good" : c.status === "partial" ? "warn" : "neutral"}>{c.status === "done" ? "Done" : c.status === "partial" ? "Partly shown" : "Open"}</Badge>
                    <span className="font-medium">{c.item}</span>
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    Owner: {c.owner}. Next: {c.next}
                    {c.evidence ? ` Evidence: ${c.evidence}${c.date ? `, ${c.date}` : ""}.` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </>
  );
}
