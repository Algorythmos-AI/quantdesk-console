import { NyTime } from "@/components/ny-time";
import { arrivalKind } from "@/lib/ny";
import { failureWords } from "@/lib/failure-words";
import { isNoneYet, sourceWords, type Source } from "@/lib/sources";
import { Badge } from "@/components/ui/badge";
import { Explain } from "@/components/ui/explain";

// The three ways a panel says it has nothing to draw. Used by the server's panels and by the browser's alike, so this
// file reads nothing and imports nothing that only the server has.

/** A read that failed: said in words, drawn as unknown, never as "ok" and never as "nothing there". */
export function ReadFailed({ what, r, source }: { what: string; r: { ok: false; reason: string; code?: string | null }; source?: Source }) {
  // The api's own "none sent yet" 404 (NO_SNAPSHOT, NO_EDITION) is not a failure: said as not reported, with its source.
  // A bare 404 stays unknown.
  if (isNoneYet(r) && source) return <NotReported what={what} why="Nothing has arrived yet." source={source} />;
  return (
    <p role="status" data-testid="read-failed" className="border-warn bg-warn-bg text-warn rounded-md border p-3 text-sm">
      <strong>{what}: unknown.</strong> {failureWords(r)} It is not known whether anything has arrived.
    </p>
  );
}

/** When anything last arrived: an instant in New York time, a session day as a day, or "never" (never a raw ISO). */
function LastArrival({ last }: { last: string | null }) {
  const kind = arrivalKind(last);
  return kind === "never" ? <>never</> : kind === "day" ? <>{last}</> : <NyTime iso={last!} />;
}

/**
 * Something the api has not been sent yet. Always one plain sentence of what is missing, who sends it and which phase
 * delivers it, and the last time anything arrived when that is known. Never drawn by colour alone and never as "ok".
 */
export function NotReported({ what, why, source, last, brief = false }: { what: string; why: string; source?: Source; last?: string | null; brief?: boolean }) {
  // `brief`: the fact (not reported, and when anything last arrived) stays in view; why, and who sends it, go behind
  // Explain. For a panel that is long missing and says so on every draw.
  if (brief)
    return (
      <div data-testid="not-reported" className="border-border bg-muted text-muted-foreground rounded-md border border-dashed p-3 text-sm">
        <p>
          <strong className="text-foreground">{what}: not reported yet.</strong>
          {last !== undefined ? <> Last arrival: <LastArrival last={last} />.</> : null}
        </p>
        <Explain className="mt-1" summary="Who sends it">
          <p className="text-xs">{why}{source ? <> {sourceWords(source)}</> : null}</p>
        </Explain>
      </div>
    );
  return (
    <p data-testid="not-reported" className="border-border bg-muted text-muted-foreground rounded-md border border-dashed p-3 text-sm">
      <strong className="text-foreground">{what}: not reported yet.</strong> {why}
      {source ? <> {sourceWords(source)}</> : null}
      {last !== undefined ? <> Last arrival: <LastArrival last={last} />.</> : null}
    </p>
  );
}

export function Skipped({ n }: { n: number }) {
  return n > 0 ? (
    <p data-testid="skipped" className="text-warn text-xs">
      {n} unreadable {n === 1 ? "row was" : "rows were"} skipped and not drawn.
    </p>
  ) : null;
}

/**
 * Account rows of an engine's snapshot that could not be read. Each may be an account holding a position, with a kill
 * or a latch on: said as "Not known" with its count, never left out and never read as "none".
 */
export function AccountsSkipped({ engine, n }: { engine: string; n: number }) {
  return n > 0 ? (
    <p data-testid={`accounts-skipped-${engine}`} className="border-warn/70 bg-warn-bg/30 rounded-card flex flex-wrap items-center gap-2 border border-dashed p-3 text-sm">
      <Badge tone="warn" unknown>Not known</Badge>
      <span>
        {n === 1 ? "1 account row" : `${n} account rows`} of this engine&apos;s snapshot could not be read: whether {n === 1 ? "that account holds" : "those accounts hold"} a position, and whether a kill or a latch is on there, is not known.
      </span>
    </p>
  ) : null;
}
