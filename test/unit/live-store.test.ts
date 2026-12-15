import { describe, expect, it } from "vitest";
import { emptyLive, liveReducer, nextRead, parseStreamEvent, restMoved, retryDelayMs, type LiveAction, type LiveOrder, type LiveState, type OrdersAnswer, type SnapshotAnswer, type StreamEvent } from "@/lib/live-store";

const E = "gap_hunter";
const row = (id: number, over: Partial<LiveOrder> = {}): LiveOrder => ({ id, event: "sent", seq: id, intent_id: `qd-${E}-20261208-${id.toString(16).padStart(16, "0")}`, engine: E, client_order_id: null, qty_filled: null, avg_price: null, reason_code: null, ts: `2026-12-08T15:00:${String(id % 60).padStart(2, "0")}.000Z`, ...over });
const orders = (ids: number[], startedAt: number, over: Partial<OrdersAnswer> = {}): OrdersAnswer => ({ rows: ids.map((i) => row(i)), skipped: 0, older: false, read: ids.length, head: Math.max(0, ...ids), lastTs: null, today: "2026-12-08", startedAt, stamp: startedAt + 5, fail: null, ...over });
const snap = (startedAt: number, positions = 0, over: Partial<SnapshotAnswer> = {}): SnapshotAnswer => ({ view: { ageS: 3, stale: false, accounts: 1, accountsMark: "m", positions: Array.from({ length: positions }, (_, i) => ({ key: `P-${i}` }) as never) }, rest: "r", skipped: 0, startedAt, stamp: startedAt + 5, fail: null, ...over });
const order = (o: number, seen: number, engine = E, s = 0): StreamEvent => ({ type: "order", cursor: { o, s }, engine, seen, order: { ...row(o), engine } });
const run = (s: LiveState, ...acts: LiveAction[]) => acts.reduce(liveReducer, s);
const ev = (event: StreamEvent): LiveAction => ({ kind: "event", event });
const ids = (s: LiveState, engine = E) => s.engines[engine]!.orders!.rows.map((r) => r.id);
const seeded = (startedAt = 1000) => run(emptyLive(), { kind: "seed", engine: E, orders: orders([1, 2, 3], startedAt), snapshot: snap(startedAt) });

describe("the live store's rules", () => {
  it("is seeded from the server's draw", () => {
    const s = seeded();
    expect(ids(s)).toEqual([1, 2, 3]);
    expect(nextRead(s)).toBeNull();
  });

  it("reads the engine again on the first event of a stream: it has nothing to follow on from", () => {
    const s = run(seeded(), ev(order(4, 2000)));
    expect(ids(s)).toEqual([1, 2, 3]);
    expect(s.counts.gaps).toBe(1);
    expect(nextRead(s)).toEqual({ engine: E, orders: true });
  });

  it("puts an event that follows straight on in its place, without a read", () => {
    const s = run(seeded(), ev(order(4, 2000)), { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 2100), snapshot: snap(2100) }, ev(order(5, 2500)));
    expect(ids(s)).toEqual([1, 2, 3, 4, 5]);
    expect(s.counts.applied).toBe(1);
    expect(nextRead(s)).toBeNull();
    expect(Object.keys(s.engines[E]!.unconfirmed)).toEqual(["5"]);
  });

  const live = () => run(seeded(), ev(order(4, 2000)), { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 2100), snapshot: snap(2100) });

  it("takes an event once: the same cursor again changes nothing", () => {
    const once = run(live(), ev(order(5, 2500)));
    const twice = run(once, ev(order(5, 2600)));
    expect(ids(twice)).toEqual([1, 2, 3, 4, 5]);
    expect(twice.counts.duplicates).toBe(1);
    expect(twice.engines).toBe(once.engines);
  });

  it("ignores an event that arrives after a later one, and never puts it in out of order", () => {
    const s = run(live(), ev(order(5, 2500)), ev(order(6, 2600)), ev(order(5, 2700)));
    expect(ids(s)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(s.counts.duplicates).toBe(1);
  });

  it("never fills a gap by guessing: an event that skips a number is not put in place, and the engine is read", () => {
    const s = run(live(), ev(order(7, 2500)));
    expect(ids(s)).toEqual([1, 2, 3, 4]);
    expect(s.counts.gaps).toBe(2);
    expect(nextRead(s)).toEqual({ engine: E, orders: true });
  });

  it("counts the cursor across engines: another engine's event is no gap, and is not this engine's row", () => {
    const s = run(live(), ev(order(5, 2500, "options_clone")), ev(order(6, 2600)));
    expect(ids(s)).toEqual([1, 2, 3, 4, 6]);
    expect(s.counts.gaps).toBe(1);
  });

  it("reads the engine when an event follows on but its fields did not come with it", () => {
    const s = run(live(), ev({ type: "order", cursor: { o: 5, s: 0 }, engine: E, seen: 2500, order: null }));
    expect(ids(s)).toEqual([1, 2, 3, 4]);
    expect(nextRead(s)).toEqual({ engine: E, orders: true });
  });

  it("does not put a row in place that the list already holds, or that is at or under the list's head", () => {
    const s = run(seeded(), ev(order(2, 1500)), { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3], 1600), snapshot: snap(1600) }, ev(order(3, 1700)));
    expect(ids(s)).toEqual([1, 2, 3]);
    expect(s.counts.applied).toBe(0);
  });

  it("reads every engine again on a snapshot event, and takes the same snapshot cursor once", () => {
    const s = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }));
    expect(nextRead(s)).toEqual({ engine: E, orders: true });
    const again = run(s, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 3000), snapshot: snap(3000, 1) }, ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }));
    expect(again.engines[E]!.snapshot!.view!.positions).toHaveLength(1);
    expect(nextRead(again)).toBeNull();
    expect(again.counts.duplicates).toBe(1);
  });

  it("allows one read at a time, and an event during a read asks for another after it (a trailing read)", () => {
    let s = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }), { kind: "read_started", engine: E });
    expect(s.reading).toBe(E);
    expect(nextRead(s)).toBeNull();
    s = run(s, ev({ type: "snapshot", cursor: { o: 4, s: 2 }, seen: 2950 }));
    expect(nextRead(s)).toBeNull();
    s = run(s, { kind: "read_started", engine: E });
    expect(s.counts.reads).toBe(2); // the second start changed nothing: a read was under way
    s = run(s, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 3000), snapshot: snap(3000) });
    expect(nextRead(s)).toEqual({ engine: E, orders: true });
  });

  describe("an answer of the server over what is held", () => {
    it("replaces the list and confirms the rows it carries", () => {
      const s = run(live(), ev(order(5, 2500)), { kind: "seed", engine: E, orders: orders([1, 2, 3, 4, 5], 2600), snapshot: snap(2600) });
      expect(ids(s)).toEqual([1, 2, 3, 4, 5]);
      expect(s.engines[E]!.unconfirmed).toEqual({});
    });

    it("keeps a row from the stream that the answer could not have carried: the read began before the row was sent", () => {
      const s = run(live(), ev(order(5, 2500)), { kind: "seed", engine: E, orders: orders([1, 2, 3, 4], 2400), snapshot: snap(2400) });
      expect(ids(s)).toEqual([1, 2, 3, 4, 5]);
      expect(Object.keys(s.engines[E]!.unconfirmed)).toEqual(["5"]);
    });

    it("drops a row from the stream that the answer should have carried and did not", () => {
      const s = run(live(), ev(order(5, 2500)), { kind: "seed", engine: E, orders: orders([1, 2, 3, 4], 2600, { head: 6 }), snapshot: snap(2600) });
      expect(ids(s)).toEqual([1, 2, 3, 4]);
    });

    it("ignores an answer that was asked for before the one it holds", () => {
      const s = run(live(), { kind: "seed", engine: E, orders: orders([1, 2], 900), snapshot: snap(900, 2) });
      expect(ids(s)).toEqual([1, 2, 3, 4]);
      expect(s.engines[E]!.snapshot!.view!.positions).toHaveLength(0);
    });

    it("draws a failed full draw as failed, and keeps what is held when a read between draws fails", () => {
      const failed = orders([], 3000, { fail: { reason: "unavailable", code: null } });
      const draw = run(live(), { kind: "seed", engine: E, orders: failed, snapshot: snap(3000) });
      expect(draw.engines[E]!.orders!.fail).not.toBeNull();
      const between = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }), { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: failed, snapshot: snap(3000, 0, { view: null, fail: { reason: "unavailable", code: null } }) });
      expect(ids(between)).toEqual([1, 2, 3, 4]);
      expect(between.engines[E]!.behind).toBe(true);
      expect(between.engines[E]!.snapshot!.view).not.toBeNull();
      expect(between.reading).toBeNull();
      // The next full draw clears it.
      expect(run(between, { kind: "seed", engine: E, orders: orders([1, 2, 3, 4], 4000), snapshot: snap(4000) }).engines[E]!.behind).toBe(false);
    });

    it("marks the engine as possibly behind when a read got no answer at all, and frees the store for the next read", () => {
      const s = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }), { kind: "read_started", engine: E }, { kind: "read_failed", engine: E });
      expect(s.reading).toBeNull();
      expect(s.engines[E]!.behind).toBe(true);
      expect(nextRead(s)).toBeNull();
    });
  });

  it("the draw a panel already holds, put over the store again, does not clear what a failed read marked: only a newer draw does", () => {
    const seed = { kind: "seed" as const, engine: E, orders: orders([1, 2, 3], 1000), snapshot: snap(1000) };
    const s = run(live(), seed, ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }), { kind: "read_started", engine: E }, { kind: "read_failed", engine: E });
    expect(s.engines[E]!.behind).toBe(true);
    // Every panel puts its own draw over the store at each render.
    expect(run(s, seed).engines[E]!.behind).toBe(true);
    expect(run(s, { ...seed, orders: orders([1, 2, 3, 4], 4000), snapshot: snap(4000) }).engines[E]!.behind).toBe(false);
  });

  it("a read that failed says so for the engines still waiting for theirs too: they are known to need one and have none", () => {
    const P = "options_clone";
    const two = run(live(), { kind: "seed", engine: P, orders: null, snapshot: snap(2200) }, ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }));
    const none = run(two, { kind: "read_started", engine: E }, { kind: "read_failed", engine: E });
    expect(none.engines[P]).toMatchObject({ need: true, behind: true });
    const bad = snap(3000, 0, { view: null, fail: { reason: "unavailable", code: null } });
    const failed = run(two, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 3000), snapshot: bad });
    expect(failed.engines[P]).toMatchObject({ need: true, behind: true });
    // It is still read next, and its own answer clears the mark.
    expect(nextRead(none)).toEqual({ engine: P, orders: false });
    expect(run(none, { kind: "read_started", engine: P }, { kind: "read_done", engine: P, orders: null, snapshot: snap(3100, 1) }).engines[P]).toMatchObject({ need: false, behind: false });
    // A read that was answered leaves the waiting ones as they are.
    expect(run(two, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 3000), snapshot: snap(3000, 1) }).engines[P]!.behind).toBe(false);
  });

  it("an engine whose page shows only its positions is read without its order events, and an order event or a gap is not its concern", () => {
    const P = "options_clone";
    let s = run(live(), { kind: "seed", engine: P, orders: null, snapshot: snap(2200) });
    s = run(s, ev(order(5, 2500, P)), ev(order(9, 2600, P)));
    expect(s.engines[P]!.need).toBe(false);
    expect(nextRead(s)).toEqual({ engine: E, orders: true }); // the gap is the listed engine's concern
    s = run(s, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 2700), snapshot: snap(2700) }, ev({ type: "snapshot", cursor: { o: 9, s: 1 }, seen: 2750 }));
    s = run(s, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 2800), snapshot: snap(2800) });
    expect(nextRead(s)).toEqual({ engine: P, orders: false });
    s = run(s, { kind: "read_started", engine: P }, { kind: "read_done", engine: P, orders: null, snapshot: snap(2900, 2) });
    expect(s.engines[P]!.snapshot!.view!.positions).toHaveLength(2);
    expect(s.engines[P]!.orders).toBeNull();
    expect(nextRead(s)).toBeNull();
  });

  it("reads an engine that joins after an event it could not hear: the event was sent after its draw's reads began", () => {
    const P = "options_clone";
    const heard = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 5000 }));
    // Its page's reads began before the event was sent: the draw may not have what the event announced.
    expect(run(heard, { kind: "seed", engine: P, orders: orders([], 4900), snapshot: snap(4900) }).engines[P]!.need).toBe(true);
    // Its page's reads began after it: the draw has it.
    expect(run(heard, { kind: "seed", engine: P, orders: orders([], 5100), snapshot: snap(5100) }).engines[P]!.need).toBe(false);
    // An engine already held was marked by the event itself, and a later draw of it does not ask again.
    const read = run(heard, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 5200), snapshot: snap(5200) });
    expect(run(read, { kind: "seed", engine: E, orders: orders([1, 2, 3, 4], 4950), snapshot: snap(4950) }).engines[E]!.need).toBe(false);
  });

  it("reads every engine again when the stream comes up, the first time and every time after", () => {
    const s = run(live(), { kind: "seed", engine: "options_clone", orders: orders([], 2000), snapshot: snap(2000) }, { kind: "up", seen: 6000 });
    expect(Object.values(s.engines).every((e) => e.need)).toBe(true);
    expect(s.heard).toBe(6000);
  });

  it("the stream's first word reads an engine drawn before it, also one whose panel joins after that word", () => {
    const P = "options_clone";
    // Nothing is held yet when the stream says its first word: the panels are still arriving.
    const up = run(emptyLive(), { kind: "up", seen: 5000 });
    // A panel drawn from reads begun before that word: whatever changed in between was told to no one.
    expect(run(up, { kind: "seed", engine: P, orders: orders([], 4000), snapshot: snap(4000) }).engines[P]!.need).toBe(true);
    // A page opened later, its reads begun after: the stream was up all the while.
    expect(run(up, { kind: "seed", engine: P, orders: orders([], 5500), snapshot: snap(5500) }).engines[P]!.need).toBe(false);
    // An engine that was held when the word came is read once, and its own draw put over the store again asks for nothing more.
    const held = run(seeded(1000), { kind: "up", seen: 5000 });
    expect(held.engines[E]!.need).toBe(true);
    const read = run(held, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3], 5100), snapshot: snap(5100) });
    expect(run(read, { kind: "seed", engine: E, orders: orders([1, 2, 3], 1000), snapshot: snap(1000) }).engines[E]!.need).toBe(false);
  });

  describe("a read that failed is tried again", () => {
    const failing = () => run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }), { kind: "read_started", engine: E }, { kind: "read_failed", engine: E });
    const again = (s: LiveState) => run(s, { kind: "retry", engine: E }, { kind: "read_started", engine: E }, { kind: "read_failed", engine: E });

    it("after one second, then two, then four, and then no more", () => {
      expect([0, 1, 2, 3, 4, 5].map(retryDelayMs)).toEqual([null, 1000, 2000, 4000, null, null]);
    });
    it("counts the failures in a row, and a retry marks the engine to be read", () => {
      const one = failing();
      expect(one.engines[E]).toMatchObject({ failures: 1, need: false, behind: true });
      const marked = run(one, { kind: "retry", engine: E });
      expect(marked.engines[E]!.need).toBe(true);
      expect(nextRead(marked)).toEqual({ engine: E, orders: true });
      expect(again(one).engines[E]!.failures).toBe(2);
      expect(again(again(again(one))).engines[E]!.failures).toBe(4);
    });
    it("a read whose answer says the api could not be read counts as a failure too", () => {
      const bad = snap(3000, 0, { view: null, fail: { reason: "unavailable", code: null } });
      const s = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }), { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 3000), snapshot: bad });
      expect(s.engines[E]).toMatchObject({ failures: 1, behind: true });
    });
    it("an answer ends the count, and so does a newer draw", () => {
      const two = again(failing());
      const ok = run(two, { kind: "retry", engine: E }, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 9000), snapshot: snap(9000) });
      expect(ok.engines[E]).toMatchObject({ failures: 0, behind: false, need: false });
      expect(run(two, { kind: "seed", engine: E, orders: orders([1, 2, 3, 4], 9000), snapshot: snap(9000) }).engines[E]).toMatchObject({ failures: 0, behind: false });
    });
    it("a retry of an engine that is not behind any more, or is not held, asks for nothing", () => {
      const s = live();
      expect(run(s, { kind: "retry", engine: E })).toBe(s);
      expect(run(s, { kind: "retry", engine: "nobody" })).toBe(s);
    });
  });

  it("a read that fails as the draw before it failed leaves nothing behind: there was nothing held to be late", () => {
    // The api has no snapshot yet: the draw said so, and the read when the stream comes up says so again.
    const none = (at: number) => snap(at, 0, { view: null, rest: null, fail: { reason: "not_found", code: "NO_SNAPSHOT" } });
    const s = run(emptyLive(), { kind: "seed", engine: E, orders: orders([], 1000), snapshot: none(1000) }, { kind: "up", seen: 1500 }, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([], 1600), snapshot: none(1600) });
    expect(s.engines[E]!.behind).toBe(false);
    expect(s.engines[E]!.failures).toBe(0);
    expect(s.engines[E]!.snapshot!.startedAt).toBe(1600);
    // The same for a list the draw could not read.
    const bad = (at: number) => orders([], at, { fail: { reason: "unavailable", code: null } });
    const t = run(emptyLive(), { kind: "seed", engine: E, orders: bad(1000), snapshot: snap(1000) }, { kind: "up", seen: 1500 }, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: bad(1600), snapshot: snap(1600) });
    expect(t.engines[E]!.behind).toBe(false);
    expect(t.engines[E]!.orders!.startedAt).toBe(1600);
  });

  it("a draw that brings an engine's order events to a store that held none is read again when an event passed after that draw began", () => {
    // The engine is held for its positions only (a page that shows no list of it). An order event of it passes: not its concern.
    const held = run(emptyLive(), { kind: "seed", engine: E, orders: null, snapshot: snap(1000) }, ev(order(4, 2000)), ev(order(5, 2100)));
    expect(held.engines[E]!.need).toBe(false);
    // A page that shows the list is drawn from a read begun before those events: it may not have them.
    const joined = run(held, { kind: "seed", engine: E, orders: orders([1, 2, 3], 1500), snapshot: snap(1500) });
    expect(ids(joined)).toEqual([1, 2, 3]);
    expect(joined.engines[E]!.need).toBe(true);
    // A draw begun after the last event has them, and nothing is read.
    const later = run(held, { kind: "seed", engine: E, orders: orders([1, 2, 3, 4, 5], 2500), snapshot: snap(2500) });
    expect(later.engines[E]!.need).toBe(false);
  });

  describe("an event the relay dropped", () => {
    it("is told as a gap with its cursor: every engine is read, and the next event follows on from it", () => {
      const s = run(live(), ev({ type: "gap", cursor: { o: 5, s: 0 }, seen: 2500 }));
      expect(s.engines[E]!.need).toBe(true);
      expect(s.cursor).toEqual({ o: 5, s: 0 });
      expect(s.counts.gaps).toBe(live().counts.gaps + 1);
      expect(s.heard).toBe(2500);
      const next = run(s, ev(order(6, 2600)));
      expect(next.counts.applied).toBe(s.counts.applied + 1);
    });
    it("with no cursor still has every engine read, and never takes the cursor back", () => {
      const s = run(live(), ev({ type: "gap", cursor: null, seen: 2500 }));
      expect(s.engines[E]!.need).toBe(true);
      expect(s.cursor).toEqual({ o: 4, s: 0 });
      const low = run(live(), ev({ type: "gap", cursor: { o: 2, s: 0 }, seen: 2500 }));
      expect(low.cursor).toEqual({ o: 4, s: 0 });
      expect(low.counts.restarts).toBe(0);
    });
    it("is read from the stream's frame, with or without a cursor", () => {
      expect(parseStreamEvent("gap", "o7;s2", JSON.stringify({ seen: 9 }))).toEqual({ type: "gap", cursor: { o: 7, s: 2 }, seen: 9 });
      expect(parseStreamEvent("gap", "", JSON.stringify({ seen: 9 }))).toEqual({ type: "gap", cursor: null, seen: 9 });
    });
  });

  it("says when a read shows the snapshot changed outside its positions: also from nothing to something, never from a read that failed", () => {
    expect(restMoved(snap(1000, 0, { rest: "a" }), snap(2000, 0, { rest: "a" }))).toBe(false);
    expect(restMoved(snap(1000, 0, { rest: "a" }), snap(2000, 0, { rest: "b" }))).toBe(true);
    // The api had no snapshot when the page was drawn, and has one now.
    expect(restMoved(snap(1000, 0, { view: null, rest: null }), snap(2000, 0, { rest: "b" }))).toBe(true);
    expect(restMoved(snap(1000, 0, { view: null, rest: null, fail: { reason: "not_found", code: "NO_SNAPSHOT" } }), snap(2000, 0, { rest: "b" }))).toBe(true);
    expect(restMoved(null, snap(2000, 0, { rest: "b" }))).toBe(true);
    expect(restMoved(snap(1000, 0, { rest: "a" }), snap(2000, 0, { view: null, rest: null }))).toBe(true);
    // A read that failed says nothing of the snapshot; and an answer older than what is held is not taken.
    expect(restMoved(snap(1000, 0, { rest: "a" }), snap(2000, 0, { view: null, rest: null, fail: { reason: "unavailable", code: null } }))).toBe(false);
    expect(restMoved(snap(3000, 0, { rest: "a" }), snap(2000, 0, { rest: "b" }))).toBe(false);
  });

  describe("a stream whose numbering went back", () => {
    // The page has seen up to o4;s0 (live()), and holds rows 1 to 4.
    it("is old news once or twice: an event sent again changes nothing", () => {
      const s = run(live(), ev(order(2, 3000)), ev(order(3, 3001)));
      expect(s.cursor).toEqual({ o: 4, s: 0 });
      expect(s.counts.duplicates).toBe(2);
      expect(s.engines[E]!.need).toBe(false);
      // An event that follows on in between ends the run.
      const on = run(s, ev(order(5, 3002)), ev(order(2, 3003)), ev(order(3, 3004)));
      expect(on.cursor).toEqual({ o: 5, s: 0 });
      expect(on.engines[E]!.need).toBe(false);
    });
    it("three in a row below the last one are a stream that started over: its numbering is taken, and every engine is read", () => {
      const s = run(live(), ev(order(1, 3000)), ev(order(2, 3001)), ev(order(3, 3002)));
      expect(s.cursor).toEqual({ o: 3, s: 0 });
      expect(s.engines[E]!.need).toBe(true);
      expect(s.counts.restarts).toBe(1);
      // The next one follows on from the new numbering.
      const read = run(s, { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3], 3100), snapshot: snap(3100) });
      const next = run(read, ev(order(4, 3200)));
      expect(ids(next)).toEqual([1, 2, 3, 4]);
      expect(next.counts.applied).toBe(read.counts.applied + 1);
    });
    it("an event that follows on from the new numbering while the read is still out is kept, though the list held reaches past it", () => {
      // Rows 1 to 4 are held, with the head at 4. The stream starts over at 1, 2, 3, and the read begins.
      const s = run(live(), ev(order(1, 3000)), ev(order(2, 3001)), ev(order(3, 3002)), { kind: "read_started", engine: E });
      // The new event 4 comes before the read answers; the read began before it and reaches only 3.
      const during = run(s, ev(order(4, 3200, E)));
      expect(during.counts.applied).toBe(s.counts.applied + 1);
      expect(during.engines[E]!.unconfirmed[4]).toBe(3200);
      const done = run(during, { kind: "read_done", engine: E, orders: orders([1, 2, 3], 3100), snapshot: snap(3100) });
      expect(ids(done)).toEqual([1, 2, 3, 4]);
      // It took the place of the row that had that number before, not a second place beside it.
      expect(ids(during).filter((i) => i === 4)).toHaveLength(1);
    });
    it("one far below the last is taken as that at once", () => {
      const far = run(seeded(), ev(order(50_000, 2000)), { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3], 2100), snapshot: snap(2100) });
      const s = run(far, ev(order(7, 3000)));
      expect(s.cursor).toEqual({ o: 7, s: 0 });
      expect(s.engines[E]!.need).toBe(true);
    });
    it("holds for the snapshot's number as well", () => {
      const at = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 9 }, seen: 2900 }), { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 3000), snapshot: snap(3000) });
      const s = run(at, ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 3100 }), ev({ type: "snapshot", cursor: { o: 4, s: 2 }, seen: 3200 }), ev({ type: "snapshot", cursor: { o: 4, s: 3 }, seen: 3300 }));
      expect(s.cursor).toEqual({ o: 4, s: 3 });
      expect(s.engines[E]!.need).toBe(true);
    });
  });

  it("each answer is placed by when its own read began: a draw's later snapshot is kept over an earlier read's, whatever its order events' read says", () => {
    // A read between draws began at 3000. The draw's order events were asked for at 2500, its snapshot at 3500.
    const s = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }), { kind: "read_started", engine: E }, { kind: "read_done", engine: E, orders: orders([1, 2, 3, 4], 3000), snapshot: snap(3000, 1) });
    const drawn = run(s, { kind: "seed", engine: E, orders: orders([1, 2, 3], 2500), snapshot: snap(3500, 2) });
    expect(drawn.engines[E]!.snapshot!.view!.positions).toHaveLength(2);
    expect(ids(drawn)).toEqual([1, 2, 3, 4]);
    // And the other way about.
    const older = run(s, { kind: "seed", engine: E, orders: orders([1, 2, 3, 4, 5], 3500), snapshot: snap(2500, 2) });
    expect(older.engines[E]!.snapshot!.view!.positions).toHaveLength(1);
    expect(ids(older)).toEqual([1, 2, 3, 4, 5]);
  });

  it("reads the stream's cursor by the one pattern the relay writes it with", () => {
    expect(parseStreamEvent("snapshot", "o123456789012345;s1", JSON.stringify({ at: "x", seen: 1 }))?.cursor).toEqual({ o: 123456789012345, s: 1 });
    expect(parseStreamEvent("snapshot", "o1234567890123456;s1", JSON.stringify({ at: "x", seen: 1 }))).toBeNull();
  });

  it("forgets an engine no panel shows, and a read that answers for it afterwards changes nothing", () => {
    const s = run(live(), ev({ type: "snapshot", cursor: { o: 4, s: 1 }, seen: 2900 }), { kind: "read_started", engine: E }, { kind: "drop", engine: E }, { kind: "read_done", engine: E, orders: orders([9], 5000), snapshot: snap(5000) });
    expect(s.engines).toEqual({});
    expect(s.reading).toBeNull();
  });

  it("comes to the same list after a burst of fifty events as after a read of them", () => {
    const burst = Array.from({ length: 50 }, (_, i) => ev(order(5 + i, 2500 + i)));
    const s = run(live(), ...burst);
    expect(ids(s)).toEqual(Array.from({ length: 54 }, (_, i) => i + 1));
    expect(s.counts.applied).toBe(50);
    expect(nextRead(s)).toBeNull();
  });
});

describe("an event of the console's stream, as the store takes it", () => {
  const data = JSON.stringify({ at: "2026-12-08T15:00:00.000Z", engine: E, seen: 77, order: { event: "fill", seq: 3, intent_id: "qd-gap_hunter-20261208-0000000000000001", engine: E, client_order_id: null, qty_filled: 1, avg_price: 2.5, reason_code: null, ts: "2026-12-08T15:00:00.000Z" } });
  it("reads an order event: its cursor is its id", () => {
    const e = parseStreamEvent("order", "o12;s3", data);
    expect(e).toMatchObject({ type: "order", cursor: { o: 12, s: 3 }, engine: E, seen: 77, order: { id: 12, event: "fill", avg_price: 2.5 } });
  });
  it("reads an order event with no fields as a notice only", () => {
    expect(parseStreamEvent("order", "o12;s3", JSON.stringify({ at: "x", engine: E }))).toMatchObject({ order: null });
  });
  it("reads a snapshot event as its cursor", () => {
    expect(parseStreamEvent("snapshot", "o12;s4", JSON.stringify({ at: "x", seen: 9 }))).toEqual({ type: "snapshot", cursor: { o: 12, s: 4 }, seen: 9 });
  });
  it("refuses a cursor that is not one, a type it does not know and data that is not JSON", () => {
    expect(parseStreamEvent("order", "12", data)).toBeNull();
    expect(parseStreamEvent("beat", "o1;s1", "{}")).toBeNull();
    expect(parseStreamEvent("order", "o1;s1", "{")).toBeNull();
    expect(parseStreamEvent("order", "o1;s1", JSON.stringify({ order: {} }))).toBeNull();
  });
});

describe("account marks", () => {
  it("match only for the same accounts, and hold no label", async () => {
    const { accountLabels, accountsMarkOf } = await import("@/lib/live-view");
    const a = accountLabels([{ account_ref: "live-second" }, { account_ref: "live-main" }, { account_ref: "live-main" }]);
    expect(a.names).toEqual(["live-main", "live-second"]);
    expect(a.mark).toBe(accountsMarkOf(["live-main", "live-second"]));
    expect(a.mark).not.toBe(accountsMarkOf(["live-main", "live-third"]));
    expect(a.mark).not.toMatch(/live/);
  });
});
