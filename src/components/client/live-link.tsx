"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { elapsedS, type Seen } from "@/lib/freshness";
import { browserOffline, holdsNavigation, LINK_WORDS, linkState, type NavigateLike } from "@/lib/link-state";
import { parseStreamEvent } from "@/lib/live-store";
import { REFRESH_EVERY_MS } from "./currency";
import { liveDispatch, liveHolds, liveStreamQuiet, onLiveRestChanged } from "./live-store";
import { drawArriving, drawLanded, navPending } from "./pending";
import { Button } from "@/components/ui/button";
import { askConsole, consoleSignedOut, consoleUnreachable, reloadToSignIn, stayedSince, stayHere, streamBeat, streamClosed, subscribeReach, takeAllowedLoad } from "./reach";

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

const noStay = () => 0;
const no = () => false;
/** Said when a navigation was held because the sign-in in front of the console answered for it. */
export const SIGNED_OUT_STAY_WORDS = "Signed out; staying on this page. Reload to sign in; the kill buttons stay.";
/** Said when a navigation was held because the console did not answer. */
export const STAY_WORDS = "Cannot reach the console; staying on this page. Nothing here is current until it answers again; the kill buttons stay.";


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
 * The console must answer first. A refresh that cannot reach the console is not drawn as an error either: the router
 * loads the page anew, which is then the browser's own error page. So every refresh asks the console's health route
 * first (client/reach.ts) and is not started when no answer comes: the badge then says the console cannot be reached,
 * the live rows are marked, the stream is closed, and the next tick asks again. A hard navigation the router starts
 * anyway (a draw already on its way when the network went, a tab) is held while the console is asked, and is let go
 * only when it answers; otherwise the page stays, says so, and is put right with a fresh draw once the console is back.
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
  // The console did not answer its health route (client/reach.ts).
  const [cut, setCut] = useState(false);
  const stayed = useSyncExternalStore(subscribeReach, stayedSince, noStay);
  const signedOut = useSyncExternalStore(subscribeReach, consoleSignedOut, no);
  // The relay said it did not send an event on, within the last DROPPING_FOR_MS.
  const [dropping, setDropping] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [stalled, setStalled] = useState(false);
  // A navigation was held while the console did not answer: what is on screen is the draw from before it, until the
  // fresh draw that replaces it has landed. Never "live" meanwhile.
  const [held, setHeld] = useState(false);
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
    let probing = false;
    let gone = false;
    // A hard navigation of the router was held back while the console could not be reached: its state then points at
    // a page that was never drawn, and the next draw is a fresh one of the page on screen, not a refresh.
    let heldNav = false;
    // The fresh draw in place of a held navigation is on its way: the page stays "not live" until it lands.
    let redrawing = false;
    // Draws started: an ask whose answer comes after a draw was started by something else starts none of its own.
    let drawn = 0;
    // The fresh draw of the page on screen, in place of a navigation that was held: started at once when the console
    // answers, whatever the draw before it is doing (that one was the navigation's, and never lands).
    const redraw = () => {
      heldNav = false;
      redrawing = true;
      drawn += 1;
      since.current = nowSeen();
      busy.current = true;
      const here = `${window.location.pathname}${window.location.search}`;
      startTransition(() => router.replace(here, { scroll: false }));
    };
    const start = () => {
      if (probing) return;
      probing = true;
      last.current = Date.now();
      since.current = nowSeen();
      const mine = drawn;
      void askConsole().then((ok) => {
        probing = false;
        if (!ok || gone || mine !== drawn) return;
        if (heldNav) return redraw();
        drawn += 1;
        since.current = nowSeen();
        busy.current = true;
        startTransition(() => router.refresh());
      });
    };
    // A refresh landed: the wait is over, and so is the stall if there was one.
    landed.current = () => {
      since.current = null;
      setStalled(false);
      if (!redrawing || heldNav) return;
      redrawing = false;
      setHeld(false);
      if (up) liveStreamQuiet(false);
    };
    // The browser has no network: no refresh is started. One that cannot reach the console is not drawn as an error
    // of the page: the router gives up on it by loading the page anew, which offline is the browser's own error page,
    // and the kill buttons would be gone with the console. The page is refreshed again as soon as the network is back.
    let noNet = browserOffline();
    const go = () => {
      if (noNet || probing || waiting !== null) return;
      // A held navigation's draw never lands: the next ask is not made to wait for it.
      if (heldNav) return start();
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
      streamBeat();
      setSilent(false);
      // The rows stay marked while the page shows a draw from before a held navigation.
      if (!heldNav && !redrawing) liveStreamQuiet(false);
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
      streamClosed();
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
    let unreached = consoleUnreachable();
    const open = () => {
      if (noNet || unreached) return;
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
      streamClosed();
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
    // What the last ask of the console found, wherever it was asked from. Not answering: said at once, the rows are
    // marked and the stream is closed (its relay is the console). Answering again: the stream is opened and the page
    // drawn.
    const onReach = () => {
      const now = consoleUnreachable();
      if (now === unreached) return;
      unreached = now;
      setCut(now);
      if (now) {
        liveStreamQuiet(true);
        up = false;
        setConn("reconnecting");
        es?.close();
        es = null;
        streamClosed();
        return;
      }
      heard = nowSeen();
      if (es === null) open();
      if (heldNav) redraw();
      else go();
    };
    const unsubscribe = subscribeReach(onReach);
    // A navigation that loads a new document of the console (the router's own fallback when a draw fails, a link that
    // is not the router's) is held while the console is asked; it goes only once the console answers. Where the
    // browser has no Navigation API this cannot be done, and the asks above are all there is.
    let letGo: string | null = null;
    const onNavigate = (e: Event) => {
      const n = e as Event & NavigateLike;
      if (!holdsNavigation(n, window.location.origin)) return;
      if (letGo === n.destination.url) {
        letGo = null;
        return;
      }
      if (takeAllowedLoad()) return;
      n.preventDefault();
      const to = n.destination.url;
      const how = n.navigationType;
      void askConsole().then((ok) => {
        if (!ok) {
          heldNav = true;
          setHeld(true);
          liveStreamQuiet(true);
          stayHere();
          return;
        }
        letGo = to;
        if (how === "reload") window.location.reload();
        else if (how === "replace") window.location.replace(to);
        else window.location.assign(to);
      });
    };
    const navApi = (window as unknown as { navigation?: EventTarget }).navigation;
    navApi?.addEventListener("navigate", onNavigate);
    const watch = setInterval(() => {
      if (noNet || unreached || elapsedS(heard, nowSeen()) < SILENT_AFTER_S) return;
      setSilent(true);
      liveStreamQuiet(true);
      up = false;
      es?.close();
      streamClosed();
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
      navApi?.removeEventListener("navigate", onNavigate);
      unsubscribe();
      gone = true;
      es?.close();
      streamClosed();
    };
  }, [router]);

  const state = linkState({ offline, signedOut, unreachable: cut, stalled: stalled || held, silent, conn, dropping });
  return (
    <div className="text-xs">
      <p data-testid="live-link" data-refreshing={refreshing ? "" : undefined} data-stalled={stalled ? "" : undefined} data-stream={state}>
        <Badge tone={state === "live" ? "good" : state === "connecting" ? "neutral" : state === "offline" || state === "unreachable" || state === "signed_out" ? "bad" : "warn"} unknown={state === "connecting"}>
          {/* The dot breathes only while updates really arrive: it is the stream's own state, never decoration. */}
          {state === "live" ? <span aria-hidden data-live-dot className="live-dot bg-good mr-0.5 inline-block size-1.5 rounded-full" /> : null}
          {LINK_WORDS[state]}
        </Badge>
      </p>
      {state === "signed_out" ? (
        // The sign-in in front of the console answered for it: only a full load of the page signs in again.
        <Button variant="outline" className="mt-1" data-testid="sign-in-reload" onClick={() => void reloadToSignIn()}>
          Reload to sign in
        </Button>
      ) : null}
      {stayed > 0 ? (
        <p role="alert" data-testid="stay-notice" className="text-bad mt-1 font-semibold">
          {signedOut ? SIGNED_OUT_STAY_WORDS : STAY_WORDS}
        </p>
      ) : null}
    </div>
  );
}
