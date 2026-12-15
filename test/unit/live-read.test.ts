import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadDesk } from "@/lib/desk-data";
import { liveAnswer, type OrdersRead, type SnapshotRead } from "@/lib/live-view";
import type { OrderEvent, SnapshotRow } from "@/lib/types";

const TODAY = "2026-12-08";
const NOW = Date.parse("2026-12-08T16:00:00Z");
const event = (id: number, day: string, over: Partial<OrderEvent> = {}): OrderEvent & { id: number } =>
  ({ id, schema: "quantdesk/order_event@1", event: "sent", seq: id, intent_id: `qd-options_clone-${day.replaceAll("-", "")}-0000000000000077`, engine: "options_clone", account_ref: "live-main", client_order_id: null, broker_order_id: null, broker_status: null, qty_filled: null, avg_price: null, reason_code: null, raw: null, ts: `${day}T15:00:00.000Z`, ...over }) as OrderEvent & { id: number };
const entry = [
  event(11, "2026-12-06", { event: "fill", client_order_id: "qd-options_clone-20261206-0000000000000077-e1", broker_order_id: "b-e", qty_filled: 1, avg_price: 1.1 }),
  event(12, "2026-12-06", { event: "protected", client_order_id: "qd-options_clone-20261206-0000000000000077-p1", broker_order_id: "b-stop" }),
];
const today = [event(40, TODAY), event(41, TODAY)];
const ok = (rows: (OrderEvent & { id: number })[]): OrdersRead => ({ ok: true, status: 200, data: { rows, skipped: 0, older: false } });
const held: SnapshotRead = {
  ok: true,
  status: 200,
  data: {
    skipped: 0,
    rows: [
      {
        engine: "options_clone",
        age_s: 3,
        stale: false,
        account: { grossUsd: 140, brokerPositionCount: 1 },
        state: {
          latches: [],
          positions: [{ asset_class: "option", symbol: "SPY", occ: "SPY261208C00600000", qty: 1, avg_price: 1.1, protected_at_broker: true, stop_order_ids: ["b-stop"], mark_price: 1.4, mark_at: "2026-12-08T15:59:56.000Z" }],
          working_orders: [{ client_order_id: "x-p1", broker_order_id: "b-stop", kind: "protect", side: "sell", type: "stop", qty: 1, limit_price: null, stop_price: 0.8, broker_status: "new" }],
        },
      } as unknown as SnapshotRow,
    ],
  },
};
const flat: SnapshotRead = { ok: true, status: 200, data: { skipped: 0, rows: [{ engine: "options_clone", age_s: 3, stale: false, account: { grossUsd: null, brokerPositionCount: 0 }, state: { positions: [], working_orders: [], latches: [] } } as unknown as SnapshotRow] } };

/** What a page's draw hands over: every page of order events, back to the cap. */
const drawn = (all: (OrderEvent & { id: number })[]) => liveAnswer({ orders: async () => ok(all), snapshot: async () => held }, TODAY, () => NOW, { wide: true });

describe("the mark of what a snapshot says outside its positions", () => {
  type Row = SnapshotRow & { state: { latches: string[]; positions: { mark_price: number; mark_at: string }[] }; account: { grossUsd: number } };
  const with_ = (change: (row: Row) => void): SnapshotRead => {
    const copy = structuredClone(held);
    if (copy.ok) change(copy.data.rows[0] as Row);
    return copy;
  };
  const markOf = async (snapshot: SnapshotRead) => (await liveAnswer({ orders: null, snapshot: async () => snapshot }, TODAY, () => NOW)).snapshot.rest;
  it("is the same when only a position's mark and the gross figure moved", async () => {
    const moved = with_((r) => {
      r.state.positions[0]!.mark_price = 1.9;
      r.state.positions[0]!.mark_at = "2026-12-08T15:59:59.000Z";
      r.account.grossUsd = 190;
    });
    expect(await markOf(moved)).toBe(await markOf(held));
    expect(await markOf(held)).toMatch(/^[0-9a-f]{16}$/);
  });
  it("differs when a latch is set, a working order changes or the snapshot goes stale", async () => {
    const base = await markOf(held);
    expect(await markOf(with_((r) => void r.state.latches.push("DAILY_LOSS")))).not.toBe(base);
    expect(await markOf(with_((r) => void ((r.state.working_orders[0] as { broker_status: string }).broker_status = "canceled")))).not.toBe(base);
    expect(await markOf(with_((r) => void (r.stale = true)))).not.toBe(base);
  });
  it("differs when the engine's health changes", async () => {
    type H = { state: { health: { status: string; codes: string[] } } };
    const healthy = with_((r) => void ((r as unknown as H).state.health = { status: "ok", codes: [] }));
    const base = await markOf(healthy);
    expect(await markOf(with_((r) => void ((r as unknown as H).state.health = { status: "degraded", codes: [] })))).not.toBe(base);
    expect(await markOf(with_((r) => void ((r as unknown as H).state.health = { status: "ok", codes: ["QUOTE_STALE"] })))).not.toBe(base);
    expect(await markOf(with_((r) => void ((r as unknown as H).state.health = { status: "ok", codes: [] })))).toBe(base);
  });
  it("is null when there is no snapshot to speak of", async () => {
    expect(await markOf({ ok: true, status: 200, data: { skipped: 0, rows: [] } })).toBeNull();
    expect(await markOf({ ok: false, status: 503, reason: "unavailable", code: null } as SnapshotRead)).toBeNull();
  });
});

describe("the key a position's row is drawn under", () => {
  type P = { stop_order_ids: string[] };
  const twice = (stops: [string[], string[]]): SnapshotRead => {
    const copy = structuredClone(held);
    if (copy.ok) {
      const ps = copy.data.rows[0]!.state.positions as unknown as P[];
      ps.push(structuredClone(ps[0]!));
      ps[0]!.stop_order_ids = stops[0];
      ps[1]!.stop_order_ids = stops[1];
    }
    return copy;
  };
  const keysOf = async (snapshot: SnapshotRead, events: (OrderEvent & { id: number })[]) => (await liveAnswer({ orders: async () => ok(events), snapshot: async () => snapshot }, TODAY, () => NOW, { wide: true })).snapshot.view!.positions.map((p) => p.key);
  const other = event(13, "2026-12-07", { event: "protected", intent_id: "qd-options_clone-20261207-0000000000000099", broker_order_id: "b-stop-2" });
  it("is not repeated when two trades hold the same contract: each carries its intent", async () => {
    const keys = await keysOf(twice([["b-stop"], ["b-stop-2"]]), [...entry, other]);
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toContain("0000000000000077");
    expect(keys[1]).toContain("0000000000000099");
    // The same position keeps its key when the one before it is gone.
    const alone = structuredClone(twice([["b-stop"], ["b-stop-2"]]));
    if (alone.ok) (alone.data.rows[0]!.state.positions as unknown[]).shift();
    expect(await keysOf(alone, [...entry, other])).toEqual([keys[1]]);
  });
  it("is still not repeated when neither can be tied to an intent", async () => {
    const keys = await keysOf(twice([[], []]), []);
    expect(new Set(keys).size).toBe(2);
  });
});

describe("a read between two draws, next to the page's own draw", () => {
  it("reads today's order events only while every position's entry is in them", async () => {
    const asked: (string | undefined)[] = [];
    const rows = [...today, event(30, TODAY, { event: "fill", client_order_id: "qd-options_clone-20261208-0000000000000077-e1", broker_order_id: "b-e" }), event(31, TODAY, { event: "protected", broker_order_id: "b-stop" })];
    const a = await liveAnswer({ orders: async (since) => (asked.push(since), ok(rows)), snapshot: async () => held }, TODAY, () => NOW);
    expect(asked).toEqual([TODAY]);
    expect(a.snapshot.view!.positions[0]!.facts.inTradeS).not.toBeNull();
  });
  it("reads as far back as a draw does when a position was entered before today, and then says of it what the draw says", async () => {
    const asked: (string | undefined)[] = [];
    const a = await liveAnswer({ orders: async (since) => (asked.push(since), ok(since === undefined ? [...today, ...entry] : today)), snapshot: async () => held }, TODAY, () => NOW);
    expect(asked).toEqual([TODAY, undefined]);
    const d = await drawn([...today, ...entry]);
    expect(a.snapshot.view!.positions[0]!.facts).toEqual(d.snapshot.view!.positions[0]!.facts);
    expect(a.snapshot.view!.positions[0]!.facts.inTradeS).toBeGreaterThan(86_400);
    // The list itself is today's rows, from either read.
    expect(a.orders!.rows.map((r) => r.id)).toEqual(d.orders!.rows.map((r) => r.id));
    expect(a.orders!.rows.map((r) => r.id).sort()).toEqual([40, 41]);
  });
  it("does not read further back with no position, or when the first read failed", async () => {
    const asked: (string | undefined)[] = [];
    await liveAnswer({ orders: async (since) => (asked.push(since), ok(today)), snapshot: async () => flat }, TODAY, () => NOW);
    expect(asked).toEqual([TODAY]);
    const failed = await liveAnswer({ orders: async (since) => (asked.push(since), { ok: false, reason: "unavailable", status: 503, code: null }), snapshot: async () => held }, TODAY, () => NOW);
    expect(asked).toEqual([TODAY, TODAY]);
    expect(failed.orders!.fail).not.toBeNull();
  });
  it("without the order events, reads the snapshot alone", async () => {
    let asked = 0;
    const a = await liveAnswer({ orders: null, snapshot: async () => ((asked += 1), held) }, TODAY, () => NOW);
    expect(a.orders).toBeNull();
    expect(asked).toBe(1);
    expect(a.snapshot.view!.positions).toHaveLength(1);
  });
  it("stamps each answer with the start of its own read", async () => {
    let clock = 1000;
    const a = await liveAnswer({ orders: async () => ((clock += 50), ok(today)), snapshot: async () => ((clock += 50), flat) }, TODAY, () => clock);
    expect(a.orders!.startedAt).toBe(1000);
    expect(a.snapshot.startedAt).toBe(1000);
  });
});

describe("the desk's reads", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it("say when the snapshots were asked for, which is after the control state answered", async () => {
    const server = createServer((req, res) => {
      const answer = () => {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "INTERNAL", codes: ["INTERNAL"] }));
      };
      if ((req.url ?? "").startsWith("/control/state")) setTimeout(answer, 200);
      else answer();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const dir = mkdtempSync(join(tmpdir(), "qd-secrets-"));
      writeFileSync(join(dir, "qd_console_key"), "vector-key-not-a-secret\n");
      process.env.QD_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      process.env.QD_SECRETS_DIR = dir;
      const d = await loadDesk();
      expect(d.snapshotsStartedAt - d.startedAt).toBeGreaterThanOrEqual(190);
      expect(d.snapshotsStartedAt).toBeLessThanOrEqual(d.now.getTime());
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe("a snapshot with more than one account's row", () => {
  type Row = SnapshotRow & { state: { latches: string[] } };
  /** `held`'s row, then a second account's row holding the same contract; `skipped` rows could not be read. */
  const twoAccounts = (change: (second: Row) => void = () => undefined, skipped = 0): SnapshotRead => {
    const copy = structuredClone(held);
    if (!copy.ok) return copy;
    const other = structuredClone(copy.data.rows[0]!) as Row;
    other.account_ref = "live-second";
    change(other);
    copy.data.rows.push(other);
    copy.data.skipped = skipped;
    return copy;
  };
  const answer = async (snapshot: SnapshotRead) => (await liveAnswer({ orders: null, snapshot: async () => snapshot }, TODAY, () => NOW)).snapshot;
  it("draws the positions of every account, each under its own key", async () => {
    const a = await answer(twoAccounts());
    expect(a.view?.positions).toHaveLength(2);
    const keys = a.view!.positions.map((p) => p.key);
    expect(new Set(keys).size).toBe(2);
  });
  it("is as old as its oldest row, and late when any row is", async () => {
    const a = await answer(twoAccounts((r) => ((r.age_s = 90), (r.stale = true))));
    expect(a.view).toMatchObject({ ageS: 90, stale: true });
  });
  it("marks a change on the second account's row outside its positions", async () => {
    const before = (await answer(twoAccounts())).rest;
    const after = (await answer(twoAccounts((r) => (r.state.latches = ["DAY_LOSS"])))).rest;
    expect(after).not.toBe(before);
  });
  it("carries the count of rows that could not be read", async () => {
    expect((await answer(twoAccounts(undefined, 1))).skipped).toBe(1);
  });
});

describe("the mark of a snapshot with rows that could not be read", () => {
  it("changes when a row turns unreadable while the readable ones stay the same", async () => {
    const markOf = async (snapshot: SnapshotRead) => (await liveAnswer({ orders: null, snapshot: async () => snapshot }, TODAY, () => NOW)).snapshot.rest;
    const one = structuredClone(held);
    if (one.ok) one.data.skipped = 1;
    expect(await markOf(one)).not.toBe(await markOf(held));
  });
});
