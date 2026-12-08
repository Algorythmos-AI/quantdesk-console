"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { REFRESH_EVERY_MS } from "./currency";
import { drawArriving, navPending } from "./pending";

type Conn = "connecting" | "live" | "reconnecting";

/** Minimum gap between page refreshes caused by the stream: a burst of events draws once. */
const BURST_MS = 2000;
/** How often a refresh that had to wait looks again. */
const WAIT_STEP_MS = 250;

/**
 * The live updates: an EventSource on the console's own `/api/stream`, which relays the api's `/sse` with the
 * console's key. Each event refreshes the server-rendered page (never more than every two seconds), and a timer
 * refreshes it every ten. The badge says whether the stream is up; a page never claims to be live while this says
 * otherwise.
 *
 * One draw at a time. A refresh is not started while the one before it is still arriving, while a navigation is
 * under way, or while a part of the page still shows its "being read" placeholder. A refresh started then would
 * replace a draw that had not finished, and a desk that answers slower than the timer would never finish one. The
 * refresh that had to wait runs as soon as the draw before it is done, however long that takes.
 */
export function LiveLink() {
  const router = useRouter();
  const [conn, setConn] = useState<Conn>("connecting");
  const [refreshing, startTransition] = useTransition();
  const busy = useRef(false);
  const last = useRef(0);

  useEffect(() => {
    busy.current = refreshing;
  }, [refreshing]);

  useEffect(() => {
    let waiting: ReturnType<typeof setTimeout> | null = null;
    const go = () => {
      if (waiting !== null) return;
      if (busy.current || navPending() || drawArriving()) {
        waiting = setTimeout(() => {
          waiting = null;
          go();
        }, WAIT_STEP_MS);
        return;
      }
      last.current = Date.now();
      busy.current = true;
      startTransition(() => router.refresh());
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
      es.close();
    };
  }, [router]);

  return (
    <p className="text-xs" data-testid="live-link" data-refreshing={refreshing ? "" : undefined}>
      <Badge tone={conn === "live" ? "good" : conn === "connecting" ? "neutral" : "warn"} unknown={conn === "connecting"}>
        {conn === "live" ? "Live updates on" : conn === "connecting" ? "Connecting" : "Updates paused, retrying"}
      </Badge>
    </p>
  );
}
