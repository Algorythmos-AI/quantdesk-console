import { apiOpen } from "@/lib/api";
import { CURSOR } from "@/lib/cursor";
import { fromOwnPage } from "@/lib/same-origin";
import { OUTAGE_FRAME, relayStream, type DropCounts } from "@/lib/stream-relay";

// The api's live stream, relayed with the console's key (a browser cannot sign). The browser does not get the api's
// events as they are: each one is read, checked against its contract, the denylist and the account label, and sent on
// as the fields the page draws from (src/lib/stream-relay.ts). One that does not fit is dropped and counted.
// `Last-Event-ID` is passed on so a reconnect resumes where it left off.
export const dynamic = "force-dynamic";

/** How often, at most, one connection writes its count of dropped events to the log. */
const DROP_LOG_EVERY_MS = 60_000;

/** The first drop is written at once, later ones at most once a minute, and what is still unwritten when the stream ends. */
function dropLog(): (counts: DropCounts, ended: boolean) => void {
  let last = 0;
  let written = "";
  return (counts, ended) => {
    const now = Date.now();
    // Counts only: no event, no field name, no value.
    const line = JSON.stringify({ level: "warn", event: "stream_events_dropped", ...counts });
    if (line === written || Object.values(counts).every((n) => n === 0)) return;
    if (!ended && now - last < DROP_LOG_EVERY_MS) return;
    last = now;
    written = line;
    process.stdout.write(`${line}\n`);
  };
}

export async function GET(req: Request): Promise<Response> {
  // Only the console's own pages are given the stream (lib/same-origin.ts). Nothing is asked of the api for anyone else.
  if (!fromOwnPage(req.headers)) {
    return new Response(JSON.stringify({ error: "CROSS_SITE", codes: ["CROSS_SITE"] }), { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
  const extra: Record<string, string> = {};
  const last = req.headers.get("last-event-id");
  if (last && CURSOR.test(last)) extra["last-event-id"] = last;
  const upstream = await apiOpen("/sse", extra, req.signal);
  if (!upstream || upstream.status !== 200 || !upstream.body) {
    upstream?.body?.cancel().catch(() => undefined);
    // Not a 5xx: the page is fine, only its live updates are paused. The client reads the event, says so, and the
    // browser reconnects after `retry` milliseconds. The relay says the same when the api says it on an open stream.
    return new Response(OUTAGE_FRAME, {
      status: 200,
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  }
  return new Response(relayStream(upstream.body, dropLog()), {
    status: 200,
    headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
