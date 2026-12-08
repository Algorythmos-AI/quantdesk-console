import { failureWords } from "@/lib/failure-words";
import { isNoneYet, sourceWords, type Source } from "@/lib/sources";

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

/**
 * Something the api has not been sent yet. Always one plain sentence of what is missing, who sends it and which phase
 * delivers it, and the last time anything arrived when that is known. Never drawn by colour alone and never as "ok".
 */
export function NotReported({ what, why, source, last }: { what: string; why: string; source?: Source; last?: string | null }) {
  return (
    <p data-testid="not-reported" className="border-border bg-muted text-muted-foreground rounded-md border border-dashed p-3 text-sm">
      <strong className="text-foreground">{what}: not reported yet.</strong> {why}
      {source ? <> {sourceWords(source)}</> : null}
      {last !== undefined ? <> Last arrival: {last ?? "never"}.</> : null}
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
