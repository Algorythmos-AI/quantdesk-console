"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { REFRESH_EVERY_MS } from "./currency";

type Conn = "connecting" | "live" | "reconnecting";

/** Minimum gap between page refreshes caused by the stream: a burst of events draws once. */
const BURST_MS = 2000;

/**
 * The live updates: an EventSource on the console's own `/api/stream`, which relays the api's `/sse` with the
 * console's key. Each event refreshes the server-rendered page (never more than every two seconds), and a timer refreshes it every ten. The badge says
 * whether the stream is up; a page never claims to be live while this says otherwise.
 */
export function LiveLink() {
  const router = useRouter();
  const [conn, setConn] = useState<Conn>("connecting");
  const last = useRef(0);

  useEffect(() => {
    const es = new EventSource("/api/stream");
    const refresh = () => {
      const now = Date.now();
      if (now - last.current >= BURST_MS) {
        last.current = now;
        router.refresh();
      }
    };
    // Events refresh at once; the timer refreshes anyway, so a silent stream cannot leave an old page standing.
    const timer = setInterval(() => {
      last.current = Date.now();
      router.refresh();
    }, REFRESH_EVERY_MS);
    es.onopen = () => setConn("live");
    es.onerror = () => setConn("reconnecting");
    es.addEventListener("unavailable", () => setConn("reconnecting"));
    es.addEventListener("order", refresh);
    es.addEventListener("snapshot", refresh);
    return () => {
      clearInterval(timer);
      es.close();
    };
  }, [router]);

  return (
    <p className="text-xs" data-testid="live-link">
      <Badge tone={conn === "live" ? "good" : conn === "connecting" ? "neutral" : "warn"} unknown={conn === "connecting"}>
        {conn === "live" ? "Live updates on" : conn === "connecting" ? "Connecting" : "Updates paused, retrying"}
      </Badge>
    </p>
  );
}
