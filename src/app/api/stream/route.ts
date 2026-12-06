import { apiOpen } from "@/lib/api";

// The api's live stream, relayed with the console's key (a browser cannot sign). The stream is the api's own: events
// are not read or rewritten here, and `Last-Event-ID` is passed on so a reconnect resumes where it left off.
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const extra: Record<string, string> = {};
  const last = req.headers.get("last-event-id");
  if (last && /^o\d{1,18};s\d{1,18}$/.test(last)) extra["last-event-id"] = last;
  const upstream = await apiOpen("/sse", extra, req.signal);
  if (!upstream || upstream.status !== 200 || !upstream.body) {
    upstream?.body?.cancel().catch(() => undefined);
    // Not a 5xx: the page is fine, only its live updates are paused. The client reads the event, says so, and the
    // browser reconnects after `retry` milliseconds.
    return new Response("retry: 10000\nevent: unavailable\ndata: {}\n\n", {
      status: 200,
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  }
  return new Response(upstream.body, {
    status: 200,
    headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
}
