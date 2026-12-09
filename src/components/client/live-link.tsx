"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { elapsedS, type Seen } from "@/lib/freshness";
import { browserOffline, LINK_WORDS, linkState } from "@/lib/link-state";
import { parseStreamEvent } from "@/lib/live-store";
import { REFRESH_EVERY_MS } from "./currency";
import { liveDispatch, liveHolds, liveStreamQuiet, onLiveRestChanged } from "./live-store";
import { drawArriving, drawLanded, navPending } from "./pending";

type Conn = "connecting" | "live" | "reconnecting";

/** Minimum gap between page refreshes caused by the stream: a burst of events draws once, after its last event. */
const BURST_MS = 2000;
/** How long after the relay last dropped an event the header goes on saying that not every event is shown. */
const DROPPING_FOR_MS = 60_000;
/** How often a refresh that had to wait looks again. */
const WAIT_STEP_MS = 250;
/**
 * The longest a refresh waits for the draw before it. A read is given up on after five seconds, so a draw of a desk
 * that does not answer is done well inside this; past it the draw is taken as lost, not as slow.
 */
const STALL_MS = 20_000;
/**
 * The longest the stream may say nothing. The api writes a keep-alive every fifteen seconds when it has no event, and
 * the console's relay sends each one on as a `beat`: three missed in a row is a stream that is open and dead.
 */
export const SILENT_AFTER_S = 45;

const nowSeen = (): Seen => ({ wallMs: Date.now(), monoMs: performance.now() });
/**
 * Milliseconds the browser was awake since `then`: the smaller of its two clocks' counts. A computer that slept, or a
 * clock that was set forward, has not waited that long for an answer, and a refresh is not called lost for it.
 */
const awakeMs = (then: Seen): number => {
  const now = nowSeen();
  return Math.max(0, Math.min(now.wallMs - then.wallMs, now.monoMs - then.monoMs));
};

/**
 * The live updates: an EventSource on the console's own `/api/stream`, which relays the api's `/sse` with the
 * console's key. Each event is handed to the page's live store (live-store.tsx), which puts an order event in its
 * place and reads an engine again when it must. An order event also refreshes the server-rendered page, for everything
 * the store does not hold (never more than every two seconds, and always once after the last event of a burst); a
 * snapshot event does so only on a page with no live rows, since on the others the store's read is what it costs. A
 * timer refreshes the page every ten seconds whatever the stream does. The badge says whether the stream is up; a page never
 * claims to be live while this says otherwise.
 *
 * Up means heard from. The relay answers 200 even when it cannot reach the api, so an open connection says nothing:
 * the badge reads "Live updates on" only once the relay has sent a word (an event or a `beat`), and when no word has
 * come for SILENT_AFTER_S it says the updates are silent, tells the store (its panels then say their rows change only
 * with each draw), and opens the stream anew, again every SILENT_AFTER_S until one answers.
 *
 * One draw at a time. A refresh is not started while the one before it is still arriving, while a navigation is
 * under way, or while a part of the page still shows its "being read" placeholder. A refresh started then would
 * replace a draw that had not finished, and a desk that answers slower than the timer would never finish one. The
 * refresh that had to wait runs as soon as the draw before it is done.
 *
 * No network (the browser's own word, `browserOffline`): the badge says so at once and the live rows are marked as
 * not updated, no refresh is started (the router would answer one that cannot reach the console by loading the page
 * anew, which offline is the browser's error page, with the kill buttons gone), and the stream is closed. When the
 * network is back the stream is opened and the page refreshed at once.
 *
 * The wait has a limit (STALL_MS). A draw that has not finished by then got no answer: the badge says the updates are
 * stalled, and a new refresh is started in its place, then another every STALL_MS until one lands. So at most one
 * refresh is started per STALL_MS while nothing answers, and the page is current again by itself once something does.
 */
export function LiveLink() {
  const router = useRouter();
  const [conn, setConn] = useState<Conn>("connecting");
  const [silent, setSilent] = useState(false);
  // The browser says it has no network (lib/control-form.ts `browserOffline`).
  const [offline, setOffline] = useState(false);
  // The relay said it did not send an event on, within the last DROPPING_FOR_MS.
  const [dropping, setDropping] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [stalled, setStalled] = useState(false);
  const busy = useRef(false);
  const last = useRef(0);
  // When the wait now under way began: the start of the refresh still arriving, or the first look that had to wait.
  const since = useRef<Seen | null>(null);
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
    let trailing: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      last.current = Date.now();
      since.current = nowSeen();
      busy.current = true;
      startTransition(() => router.refresh());
    };
    // A refresh landed: the wait is over, and so is the stall if there was one.
    landed.current = () => {
      since.current = null;
      setStalled(false);
    };
    // The browser has no network: no refresh is started. One that cannot reach the console is not drawn as an error
    // of the page: the router gives up on it by loading the page anew, which offline is the browser's own error page,
    // and the kill buttons would be gone with the console. The page is refreshed again as soon as the network is back.
    let noNet = browserOffline();
    const go = () => {
      if (noNet || waiting !== null) return;
      if (busy.current || navPending() || drawArriving()) {
        since.current ??= nowSeen();
        if (awakeMs(since.current) >= STALL_MS) {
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
    // An event inside the two seconds after a refresh is not lost: one refresh is owed, and runs when they are over.
    const refreshSoon = () => {
      const wait = last.current + BURST_MS - Date.now();
      if (wait <= 0) return go();
      trailing ??= setTimeout(() => {
        trailing = null;
        go();
      }, wait);
    };

    let es: EventSource | null = null;
    // When the stream last said anything, or when it was last opened if it has said nothing since.
    let heard = nowSeen();
    let up = false;
    /** `seen`: the console's clock in the word (every beat and event of the relay carries it). */
    const word = (seen: number) => {
      heard = nowSeen();
      setSilent(false);
      liveStreamQuiet(false);
      if (up) return;
      up = true;
      setConn("live");
      // The first word, or the first after being down: whatever passed before it was told to no one, so the store
      // reads its engines, and those drawn before this word whose panels are still arriving.
      liveDispatch({ kind: "up", seen });
    };
    const seenOf = (data: string): number => {
      try {
        const d: unknown = JSON.parse(data);
        const seen = typeof d === "object" && d !== null ? (d as { seen?: unknown }).seen : undefined;
        return typeof seen === "number" && Number.isFinite(seen) ? seen : 0;
      } catch {
        return 0;
      }
    };
    const down = () => {
      up = false;
      setConn("reconnecting");
    };
    const onEvent = (e: MessageEvent<string>) => {
      const ev = parseStreamEvent(e.type, e.lastEventId, e.data);
      word(ev ? ev.seen : seenOf(e.data));
      if (ev) liveDispatch({ kind: "event", event: ev });
      // One way of catching up per event, not two. A snapshot event on a page with live rows is the store's: it
      // reads the engines again, and the page is drawn only if that read shows a change outside the positions
      // (onLiveRestChanged, below); otherwise the rest of the page follows with its next timed draw. Every other event (an
      // order event, which the store puts in place without a read; anything on a page with no live rows) is the
      // page's: one refresh, after the last of a burst.
      if (ev !== null && ev.type === "snapshot" && liveHolds()) return;
      refreshSoon();
    };
    let droppingOver: ReturnType<typeof setTimeout> | null = null;
    // The relay did not send an event on. What it was is not known here: the store reads its engines again, a page
    // with no live rows is drawn again, and the header says that not every event is shown, until none has been
    // dropped for a while.
    const onGap = (e: MessageEvent<string>) => {
      const ev = parseStreamEvent("gap", e.lastEventId, e.data);
      word(ev ? ev.seen : seenOf(e.data));
      if (ev) liveDispatch({ kind: "event", event: ev });
      setDropping(true);
      if (droppingOver !== null) clearTimeout(droppingOver);
      droppingOver = setTimeout(() => setDropping(false), DROPPING_FOR_MS);
      if (!liveHolds()) refreshSoon();
    };
    const open = () => {
      if (noNet) return;
      es = new EventSource("/api/stream");
      es.onerror = down;
      es.addEventListener("unavailable", down);
      es.addEventListener("beat", (e) => word(seenOf((e as MessageEvent<string>).data)));
      es.addEventListener("gap", (e) => onGap(e as MessageEvent<string>));
      es.addEventListener("order", onEvent);
      es.addEventListener("snapshot", onEvent);
    };
    open();
    onLiveRestChanged(refreshSoon);
    // No network: the page says so at once, not after the stream's silence limit (an open stream may not notice for a
    // while that the network is gone), and the live rows say that nothing reaches them. The stream is closed rather than
    // left to try again into nothing.
    const lost = () => {
      noNet = true;
      setOffline(true);
      liveStreamQuiet(true);
      up = false;
      setConn("reconnecting");
      es?.close();
      es = null;
    };
    // The network is back: the stream is opened again and the page read again now, not at the next tick. The rows stay
    // marked until the stream has said a word and the reads it brings have answered.
    const back = () => {
      if (!noNet) return;
      noNet = false;
      setOffline(false);
      heard = nowSeen();
      open();
      go();
    };
    window.addEventListener("offline", lost);
    window.addEventListener("online", back);
    if (noNet) lost();
    const watch = setInterval(() => {
      if (noNet || elapsedS(heard, nowSeen()) < SILENT_AFTER_S) return;
      setSilent(true);
      liveStreamQuiet(true);
      up = false;
      es?.close();
      heard = nowSeen();
      open();
    }, 1000);
    // Events refresh at once; the timer refreshes anyway, so a silent stream cannot leave an old page standing.
    const timer = setInterval(go, REFRESH_EVERY_MS);
    return () => {
      clearInterval(timer);
      clearInterval(watch);
      if (waiting !== null) clearTimeout(waiting);
      if (trailing !== null) clearTimeout(trailing);
      if (droppingOver !== null) clearTimeout(droppingOver);
      landed.current = () => {};
      onLiveRestChanged(null);
      window.removeEventListener("offline", lost);
      window.removeEventListener("online", back);
      es?.close();
    };
  }, [router]);

  const state = linkState({ offline, stalled, silent, conn, dropping });
  return (
    <p className="text-xs" data-testid="live-link" data-refreshing={refreshing ? "" : undefined} data-stalled={stalled ? "" : undefined} data-stream={state}>
      <Badge tone={state === "live" ? "good" : state === "connecting" ? "neutral" : state === "offline" ? "bad" : "warn"} unknown={state === "connecting"}>
        {LINK_WORDS[state]}
      </Badge>
    </p>
  );
}
