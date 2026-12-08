"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { REFRESH_EVERY_MS } from "./currency";
import { drawArriving, drawLanded, navPending } from "./pending";

type Conn = "connecting" | "live" | "reconnecting";

/** Minimum gap between page refreshes caused by the stream: a burst of events draws once. */
const BURST_MS = 2000;
/** How often a refresh that had to wait looks again. */
const WAIT_STEP_MS = 250;
/**
 * The longest a refresh waits for the draw before it. A read is given up on after five seconds, so a draw of a desk
 * that does not answer is done well inside this; past it the draw is taken as lost, not as slow.
 */
const STALL_MS = 20_000;

/**
 * The live updates: an EventSource on the console's own `/api/stream`, which relays the api's `/sse` with the
 * console's key. Each event refreshes the server-rendered page (never more than every two seconds), and a timer
 * refreshes it every ten. The badge says whether the stream is up; a page never claims to be live while this says
 * otherwise.
 *
 * One draw at a time. A refresh is not started while the one before it is still arriving, while a navigation is
 * under way, or while a part of the page still shows its "being read" placeholder. A refresh started then would
 * replace a draw that had not finished, and a desk that answers slower than the timer would never finish one. The
 * refresh that had to wait runs as soon as the draw before it is done.
 *
 * The wait has a limit (STALL_MS). A draw that has not finished by then got no answer: the badge says the updates are
 * stalled, and a new refresh is started in its place, then another every STALL_MS until one lands. So at most one
 * refresh is started per STALL_MS while nothing answers, and the page is current again by itself once something does.
 */
export function LiveLink() {
  const router = useRouter();
  const [conn, setConn] = useState<Conn>("connecting");
  const [refreshing, startTransition] = useTransition();
  const [stalled, setStalled] = useState(false);
  const busy = useRef(false);
  const last = useRef(0);
  // When the wait now under way began: the start of the refresh still arriving, or the first look that had to wait.
  const since = useRef<number | null>(null);
  const landed = useRef<() => void>(() => {});

  const wasRefreshing = useRef(false);
  useEffect(() => {
    busy.current = refreshing;
    if (!refreshing) landed.current();
    // A refresh that was under way has arrived: whoever waits for a new draw is told (client/pending.ts).
    if (wasRefreshing.current && !refreshing) drawLanded();
    wasRefreshing.current = refreshing;
  }, [refreshing]);

  useEffect(() => {
    let waiting: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      last.current = Date.now();
      since.current = last.current;
      busy.current = true;
      startTransition(() => router.refresh());
    };
    // A refresh landed: the wait is over, and so is the stall if there was one.
    landed.current = () => {
      since.current = null;
      setStalled(false);
    };
    const go = () => {
      if (waiting !== null) return;
      if (busy.current || navPending() || drawArriving()) {
        since.current ??= Date.now();
        if (Date.now() - since.current >= STALL_MS) {
          setStalled(true);
          start();
        }
        waiting = setTimeout(() => {
          waiting = null;
          go();
        }, WAIT_STEP_MS);
        return;
      }
      start();
    };
    const es = new EventSource("/api/stream");
    const onEvent = () => {
      if (Date.now() - last.current >= BURST_MS) go();
    };
    // Events refresh at once; the timer refreshes anyway, so a silent stream cannot leave an old page standing.
    const timer = setInterval(go, REFRESH_EVERY_MS);
    es.onopen = () => setConn("live");
    es.onerror = () => setConn("reconnecting");
    es.addEventListener("unavailable", () => setConn("reconnecting"));
    es.addEventListener("order", onEvent);
    es.addEventListener("snapshot", onEvent);
    return () => {
      clearInterval(timer);
      if (waiting !== null) clearTimeout(waiting);
      landed.current = () => {};
      es.close();
    };
  }, [router]);

  return (
    <p className="text-xs" data-testid="live-link" data-refreshing={refreshing ? "" : undefined} data-stalled={stalled ? "" : undefined}>
      <Badge tone={stalled ? "warn" : conn === "live" ? "good" : conn === "connecting" ? "neutral" : "warn"} unknown={!stalled && conn === "connecting"}>
        {stalled ? "Updates stalled, retrying" : conn === "live" ? "Live updates on" : conn === "connecting" ? "Connecting" : "Updates paused, retrying"}
      </Badge>
    </p>
  );
}
