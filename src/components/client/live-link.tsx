"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { REFRESH_EVERY_MS } from "./currency";

type Conn = "connecting" | "live" | "reconnecting";

/** Minimum gap between page refreshes caused by the stream: a burst of events draws once. */
const BURST_MS = 2000;

/** How often a held redraw looks again, and the longest it is held: past that it goes ahead. */
const HOLD_STEP_MS = 50;
const HOLD_MAX_MS = 3000;

/**
 * True while the server's first draw of the page is still being put in place. The page arrives in parts (app/loading.tsx),
 * and until a part is placed React keeps a `<template id="B:…">` where it will go. A redraw in that window would draw
 * the part a second time beside the copy still arriving, so it waits for the template to go.
 */
const firstDrawArriving = (): boolean => document.querySelector('template[id^="B:"]') !== null;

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
    let held: ReturnType<typeof setTimeout> | null = null;
    // Redraws now, or as soon as the first draw is in place. One redraw waits at a time, and never longer than HOLD_MAX_MS.
    const redraw = (since = Date.now()) => {
      if (held !== null) return;
      if (firstDrawArriving() && Date.now() - since < HOLD_MAX_MS) {
        held = setTimeout(() => {
          held = null;
          redraw(since);
        }, HOLD_STEP_MS);
        return;
      }
      last.current = Date.now();
      router.refresh();
    };
    const refresh = () => {
      if (Date.now() - last.current >= BURST_MS) redraw();
    };
    // Events refresh at once; the timer refreshes anyway, so a silent stream cannot leave an old page standing.
    const timer = setInterval(() => redraw(), REFRESH_EVERY_MS);
    es.onopen = () => setConn("live");
    es.onerror = () => setConn("reconnecting");
    es.addEventListener("unavailable", () => setConn("reconnecting"));
    es.addEventListener("order", refresh);
    es.addEventListener("snapshot", refresh);
    return () => {
      clearInterval(timer);
      if (held !== null) clearTimeout(held);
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
