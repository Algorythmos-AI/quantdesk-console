import { describe, expect, it } from "vitest";
import { emptyLive, liveReducer, nextRead, parseStreamEvent, type LiveAction, type LiveOrder, type LiveState, type OrdersAnswer, type SnapshotAnswer, type StreamEvent } from "@/lib/live-store";

const E = "gap_hunter";
const row = (id: number, over: Partial<LiveOrder> = {}): LiveOrder => ({ id, event: "sent", seq: id, intent_id: `qd-${E}-20261208-${id.toString(16).padStart(16, "0")}`, engine: E, client_order_id: null, qty_filled: null, avg_price: null, reason_code: null, ts: `2026-12-08T15:00:${String(id % 60).padStart(2, "0")}.000Z`, ...over });
const orders = (ids: number[], startedAt: number, over: Partial<OrdersAnswer> = {}): OrdersAnswer => ({ rows: ids.map((i) => row(i)), skipped: 0, older: false, read: ids.length, head: Math.max(0, ...ids), lastTs: null, today: "2026-12-08", startedAt, stamp: startedAt + 5, fail: null, ...over });
const snap = (startedAt: number, positions = 0, over: Partial<SnapshotAnswer> = {}): SnapshotAnswer => ({ view: { ageS: 3, stale: false, positions: Array.from({ length: positions }, (_, i) => ({ key: `P-${i}` }) as never) }, skipped: 0, startedAt, stamp: startedAt + 5, fail: null, ...over });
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

  it("reads every engine again when the stream comes back", () => {
    const s = run(live(), { kind: "seed", engine: "options_clone", orders: orders([], 2000), snapshot: snap(2000) }, { kind: "reopened" });
    expect(Object.values(s.engines).every((e) => e.need)).toBe(true);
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
