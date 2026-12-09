import { describe, expect, it } from "vitest";
import { MAX_EVENT_CHARS, OUTAGE_FRAME, relayStream, SseParser, trimEvent, type DropCounts } from "@/lib/stream-relay";
import { ACCOUNT, engineState, iso, orderEvent } from "../fixtures/data";

const NOW = Date.UTC(2026, 11, 1, 15, 0, 0);
const order = (over: Record<string, unknown> = {}) => orderEvent("options_clone", NOW, 7, 1, over);
const snapshot = (over: Record<string, unknown> = {}) => ({
  schema: "quantdesk/snapshot@1",
  as_of: iso(NOW),
  account_ref: ACCOUNT,
  armed: true,
  arm_expires_at: iso(NOW + 3_600_000),
  kill_state: 0,
  engines: [engineState("gap_hunter"), engineState("options_clone")],
  ...over,
});
/** What the relay sends on of `order()`: the fields the page draws from, written again, and the console's clock. */
const SEEN = 4242;
const sent = (over: Record<string, unknown> = {}) => {
  const o = order(over);
  const at = new Date(NOW).toISOString();
  return JSON.stringify({ at, engine: o.engine, seen: SEEN, order: { event: o.event, seq: o.seq, intent_id: o.intent_id, engine: o.engine, client_order_id: o.client_order_id, qty_filled: o.qty_filled, avg_price: o.avg_price, reason_code: o.reason_code, ts: at } });
};
const frame = (id: string, event: string, data: unknown, eol = "\n") => `id: ${id}${eol}event: ${event}${eol}data: ${typeof data === "string" ? data : JSON.stringify(data)}${eol}${eol}`;

function parseAll(chunks: string[]) {
  const p = new SseParser();
  return { items: chunks.flatMap((c) => p.push(c)), parser: p };
}

describe("the stream parser", () => {
  it("reads an event with its id, name and data", () => {
    const { items } = parseAll([frame("o1;s2", "order", { a: 1 })]);
    expect(items).toEqual([{ kind: "event", id: "o1;s2", event: "order", data: '{"a":1}' }]);
  });
  it("reads the same event whatever way it is cut into chunks", () => {
    const text = frame("o1;s2", "order", { a: 1 }) + ": keep-alive\n\n" + frame("o1;s3", "snapshot", { b: 2 });
    const whole = parseAll([text]).items;
    expect(whole).toHaveLength(3);
    for (let cut = 1; cut < text.length; cut += 1) expect(parseAll([text.slice(0, cut), text.slice(cut)]).items).toEqual(whole);
    expect(parseAll([...text]).items).toEqual(whole);
  });
  it("takes CRLF and a lone CR as line ends, also when a chunk ends between the CR and the LF", () => {
    const want = [{ kind: "event", id: "o1;s2", event: "order", data: "{}" }];
    expect(parseAll([frame("o1;s2", "order", {}, "\r\n")]).items).toEqual(want);
    expect(parseAll([frame("o1;s2", "order", {}, "\r")]).items).toEqual(want);
    const crlf = frame("o1;s2", "order", {}, "\r\n");
    for (let cut = 1; cut < crlf.length; cut += 1) expect(parseAll([crlf.slice(0, cut), crlf.slice(cut)]).items).toEqual(want);
  });
  it("joins several data lines with a line feed", () => {
    const { items } = parseAll(["id: o1;s1\nevent: order\ndata: {\ndata: \"a\":1\ndata: }\n\n"]);
    expect(items).toEqual([{ kind: "event", id: "o1;s1", event: "order", data: '{\n"a":1\n}' }]);
  });
  it("reports a comment as a comment and keeps none of its text", () => {
    expect(parseAll([": anything the api wrote\n\n"]).items).toEqual([{ kind: "comment" }]);
  });
  it("ignores fields it does not know, a retry among them, and an event with no data", () => {
    expect(parseAll(["retry: 1\nfoo: bar\nid: o1;s1\nevent: order\n\n"]).items).toEqual([]);
  });
  it("drops an event larger than the limit without keeping it, counts it, and reads the next one", () => {
    const big = "x".repeat(MAX_EVENT_CHARS + 10);
    const { items, parser } = parseAll([`id: o1;s1\nevent: order\ndata: ${big}\n\n`, frame("o2;s1", "order", {})]);
    expect(items).toEqual([{ kind: "event", id: "o2;s1", event: "order", data: "{}" }]);
    expect(parser.oversized).toBe(1);
  });
  it("holds no more than the limit of a line that never ends", () => {
    const p = new SseParser();
    for (let i = 0; i < 40; i += 1) expect(p.push("y".repeat(MAX_EVENT_CHARS / 8))).toEqual([]);
    expect(p.held).toBeLessThanOrEqual(MAX_EVENT_CHARS);
    expect(p.oversized).toBe(1);
    expect(p.push("\n\n" + frame("o3;s1", "snapshot", {}))).toEqual([{ kind: "event", id: "o3;s1", event: "snapshot", data: "{}" }]);
  });
  it("drops an oversized event made of many short data lines", () => {
    const p = new SseParser();
    const line = `data: ${"z".repeat(1000)}\n`;
    let out: unknown[] = [];
    for (let i = 0; i < MAX_EVENT_CHARS / 1000 + 5; i += 1) out = out.concat(p.push(line));
    out = out.concat(p.push("\n"));
    expect(out).toEqual([]);
    expect(p.oversized).toBe(1);
  });
});

describe("what the relay forwards of an event", () => {
  const raw = (id: string | null, event: string | null, doc: unknown) => ({ kind: "event" as const, id, event, data: typeof doc === "string" ? doc : JSON.stringify(doc) });

  it("an order event becomes its type, its cursor and the fields the page draws from: no broker id or status, no raw text, no account label", () => {
    const doc = order({ broker_order_id: "b-777", broker_status: "partially_filled", avg_price: 1.23, raw: JSON.stringify({ note: "kept out" }) });
    const r = trimEvent(raw("o12;s3", "order", doc), SEEN);
    expect(r).toEqual({ ok: true, frame: `id: o12;s3\nevent: order\ndata: ${sent({ avg_price: 1.23 })}\n\n` });
    const text = JSON.stringify(r);
    for (const never of ["b-777", "partially_filled", "kept out", ACCOUNT, "account_ref", "broker", "raw", "schema"]) expect(text).not.toContain(never);
    const data = JSON.parse((r as { frame: string }).frame.split("data: ")[1]!) as { order: Record<string, unknown> };
    expect(Object.keys(data)).toEqual(["at", "engine", "seen", "order"]);
    expect(Object.keys(data.order)).toEqual(["event", "seq", "intent_id", "engine", "client_order_id", "qty_filled", "avg_price", "reason_code", "ts"]);
  });
  it("a snapshot becomes its type, its cursor, its time and the console's clock, and nothing of the document", () => {
    const r = trimEvent(raw("o12;s4", "snapshot", snapshot()), SEEN);
    expect(r).toEqual({ ok: true, frame: `id: o12;s4\nevent: snapshot\ndata: {"at":"${new Date(NOW).toISOString()}","seen":${SEEN}}\n\n` });
    expect(JSON.stringify(r)).not.toContain("AAA");
    expect(JSON.stringify(r)).not.toContain(ACCOUNT);
  });
  it("the cursor is written again from its two numbers, never copied", () => {
    const r = trimEvent(raw("o0012;s0003", "order", order()));
    expect(r.ok && r.frame.startsWith("id: o12;s3\n")).toBe(true);
  });
  it("refuses a cursor that is not one", () => {
    for (const id of [null, "", "o1", "o1;s1\u0000", "o1;s1 x", "x", "o1;s", "o-1;s1", "o1;s1;o2", `o${"9".repeat(19)};s1`]) {
      expect(trimEvent(raw(id, "order", order()))).toEqual({ ok: false, why: "bad_id" });
    }
  });
  it("refuses a type it does not know, and never repeats its name", () => {
    for (const name of [null, "message", "unavailable", "Order", "order ", "control", "<script>"]) {
      expect(trimEvent(raw("o1;s1", name, order()))).toEqual({ ok: false, why: "unknown_type" });
    }
  });
  it("refuses data that is not JSON, or not a document", () => {
    for (const data of ["", "{", "null", "[]", "3", '"order"', "{}\n{}"]) expect(trimEvent(raw("o1;s1", "order", data))).toEqual({ ok: false, why: "bad_json" });
  });
  it("refuses a document that does not fit its contract", () => {
    expect(trimEvent(raw("o1;s1", "order", {}))).toEqual({ ok: false, why: "invalid" });
    expect(trimEvent(raw("o1;s1", "order", order({ event: "nonsense" })))).toEqual({ ok: false, why: "invalid" });
    expect(trimEvent(raw("o1;s1", "order", order({ extra: 1 })))).toEqual({ ok: false, why: "invalid" });
    expect(trimEvent(raw("o1;s1", "order", snapshot()))).toEqual({ ok: false, why: "invalid" });
    expect(trimEvent(raw("o1;s1", "snapshot", order()))).toEqual({ ok: false, why: "invalid" });
    expect(trimEvent(raw("o1;s1", "snapshot", {}))).toEqual({ ok: false, why: "invalid" });
    expect(trimEvent(raw("o1;s1", "snapshot", snapshot({ engines: [{ engine: "gap_hunter" }] })))).toEqual({ ok: false, why: "invalid" });
  });
  it("refuses a document that carries a denied field, at any depth and inside the broker's raw text", () => {
    expect(trimEvent(raw("o1;s1", "order", order({ headlines: ["x"] })))).toEqual({ ok: false, why: "denied" });
    expect(trimEvent(raw("o1;s1", "order", order({ raw: JSON.stringify({ a: { subject: "x" } }) })))).toEqual({ ok: false, why: "denied" });
    expect(trimEvent(raw("o1;s1", "snapshot", snapshot({ setup: "x" })))).toEqual({ ok: false, why: "denied" });
    const deep = snapshot();
    (deep.engines[0] as { health: Record<string, unknown> }).health.catalyst_headline = "x";
    expect(trimEvent(raw("o1;s1", "snapshot", deep))).toEqual({ ok: false, why: "denied" });
  });
  it("refuses an account label that is not an account_ref", () => {
    for (const ref of ["live-1234", "ACCT", "12345678", "", "live main"]) {
      expect(trimEvent(raw("o1;s1", "order", order({ account_ref: ref })))).toEqual({ ok: false, why: "account_ref" });
      expect(trimEvent(raw("o1;s1", "snapshot", snapshot({ account_ref: ref })))).toEqual({ ok: false, why: "account_ref" });
    }
  });
});

const enc = new TextEncoder();
function upstreamOf(chunks: (string | Uint8Array)[], opts: { onCancel?: () => void; onPull?: () => void; keepOpen?: boolean } = {}): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      opts.onPull?.();
      if (i < chunks.length) {
        const x = chunks[i++]!;
        c.enqueue(typeof x === "string" ? enc.encode(x) : x);
      } else if (!opts.keepOpen) c.close();
    },
    cancel() {
      opts.onCancel?.();
    },
  }, { highWaterMark: 0 });
}
async function readAll(s: ReadableStream<Uint8Array>): Promise<string> {
  const dec = new TextDecoder();
  let out = "";
  const r = s.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) return out + dec.decode();
    out += dec.decode(value, { stream: true });
  }
}

describe("the relayed stream", () => {
  const good = frame("o5;s1", "order", order());
  const at = new Date(NOW).toISOString();

  it("forwards what fits, in order, with the api's comments as its own beat, drops the rest, and gives the counts once more at the end", async () => {
    const drops: DropCounts[] = [];
    const ends: boolean[] = [];
    const out = await readAll(
      relayStream(
        upstreamOf([
          ": quantdesk-api sse, resume with Last-Event-ID o4;s1\n\n",
          good,
          frame("o6;s1", "order", order({ headlines: ["never"] })),
          frame("o6;s2", "snapshot", snapshot({ account_ref: "live-9999" })),
          frame("o6;s3", "weird", { secret: "never" }),
          "retry: 5\n\n",
          frame("o6;s4", "snapshot", snapshot()),
        ]),
        (d, ended) => {
          drops.push({ ...d });
          ends.push(ended);
        },
        () => SEEN,
      ),
    );
    expect(ends.filter((e) => e)).toHaveLength(1);
    expect(ends.at(-1)).toBe(true);
    // The api's first line is a beat. The first dropped event is told at once as a gap with its cursor; the two that
    // follow within the second are told as one, with the last one's cursor, before the next thing sent.
    const beat = `event: beat\ndata: {"seen":${SEEN}}\n\n`;
    const gap = (id: string) => `id: ${id}\nevent: gap\ndata: {"seen":${SEEN}}\n\n`;
    expect(out).toBe(`${beat}id: o5;s1\nevent: order\ndata: ${sent()}\n\n${gap("o6;s1")}${gap("o6;s3")}id: o6;s4\nevent: snapshot\ndata: {"at":"${at}","seen":${SEEN}}\n\n`);
    expect(out).not.toMatch(/never|9999|resume|weird|retry/);
    expect(drops.at(-1)).toMatchObject({ denied: 1, account_ref: 1, unknown_type: 1 });
  });
  it("a run of dropped events is told as gaps, at most one a second, and the last one is never left untold", async () => {
    const bad = (n: number) => frame(`o${n};s1`, "order", order({ headlines: ["never"] }));
    let clock = 10_000;
    const out = await readAll(relayStream(upstreamOf([bad(6), bad(7), bad(8), bad(9), bad(10), bad(11)]), undefined, () => (clock += 100)));
    const gaps = [...out.matchAll(/id: o(\d+);s1\nevent: gap\ndata: \{"seen":(\d+)\}\n\n/g)].map((m) => ({ o: Number(m[1]), seen: Number(m[2]) }));
    expect(out.replace(/id: o\d+;s1\nevent: gap\ndata: \{"seen":\d+\}\n\n/g, "")).toBe("");
    expect(gaps[0]!.o).toBe(6);
    for (let i = 1; i < gaps.length - 1; i += 1) expect(gaps[i]!.seen - gaps[i - 1]!.seen).toBeGreaterThanOrEqual(1000);
    expect(gaps.length).toBeLessThan(6);
    // The stream ended with a drop still untold: it is told before the end.
    expect(gaps.at(-1)!.o).toBe(11);
  });
  it("tells a dropped event that has no cursor of its own as a gap without one", async () => {
    const out = await readAll(relayStream(upstreamOf([`id: nonsense\nevent: order\ndata: ${JSON.stringify(order())}\n\n`]), undefined, () => SEEN));
    expect(out).toBe(`event: gap\ndata: {"seen":${SEEN}}\n\n`);
  });
  it("an api stream that ends with its outage frame gives the browser the console's own outage frame, byte for byte, and counts no drop", async () => {
    expect(OUTAGE_FRAME).toBe("retry: 10000\nevent: unavailable\ndata: {}\n\n");
    const calls: [DropCounts, boolean][] = [];
    const out = await readAll(relayStream(upstreamOf(["retry: 10000\nevent: unavailable\ndata: {}\n\n"]), (d, ended) => calls.push([{ ...d }, ended]), () => SEEN));
    expect(out).toBe(OUTAGE_FRAME);
    // Told once, at the end, with nothing counted.
    expect(calls).toHaveLength(1);
    expect(calls[0]![1]).toBe(true);
    expect(Object.values(calls[0]![0]).every((n) => n === 0)).toBe(true);
  });
  it("what came before the outage frame is sent first, a gap that was held back too; nothing after it is read or sent, and the api's stream is closed", async () => {
    let cancelled = false;
    let pulls = 0;
    const up = upstreamOf(
      [good, frame("o6;s1", "weird", {}), frame("o6;s2", "weird", {}), "retry: 10000\nevent: unavailable\ndata: {}\n\n", good, good],
      { onCancel: () => (cancelled = true), onPull: () => (pulls += 1) },
    );
    const drops: DropCounts[] = [];
    const out = await readAll(relayStream(up, (d) => drops.push({ ...d }), () => SEEN));
    const gap = (id: string) => `id: ${id}\nevent: gap\ndata: {"seen":${SEEN}}\n\n`;
    expect(out).toBe(`id: o5;s1\nevent: order\ndata: ${sent()}\n\n${gap("o6;s1")}${gap("o6;s2")}${OUTAGE_FRAME}`);
    expect(drops.at(-1)).toMatchObject({ unknown_type: 2 }); // the two before it, not the outage
    expect(cancelled).toBe(true);
    expect(pulls).toBe(4);
  });
  it("an outage frame of the api's with other or odd data, an id or another retry still gives only the console's own frame", async () => {
    const odd = [
      'event: unavailable\ndata: {"reason":"never","account_ref":"live-9999"}\n\n',
      "retry: 1\nid: o9;s9\nevent: unavailable\ndata: never\ndata: <script>\n\n",
      "event: unavailable\r\nretry: 0\r\ndata: \r\n\r\n",
      "event:unavailable\ndata:[1,2]\nnever: never\n\n",
    ];
    for (const f of odd) {
      const drops: DropCounts[] = [];
      const out = await readAll(relayStream(upstreamOf([f]), (d) => drops.push({ ...d }), () => SEEN));
      expect(out).toBe(OUTAGE_FRAME);
      expect(drops.every((d) => Object.values(d).every((n) => n === 0))).toBe(true);
    }
    // Cut anywhere, it is the same.
    const whole = odd[1]!;
    expect(await readAll(relayStream(upstreamOf([whole.slice(0, 9), whole.slice(9, 31), whole.slice(31)]), undefined, () => SEEN))).toBe(OUTAGE_FRAME);
    // A name that only looks like it is an unknown type, as before: dropped and counted, no outage said.
    for (const name of ["Unavailable", "unavailable ", "unavailable2"]) {
      const drops: DropCounts[] = [];
      const out = await readAll(relayStream(upstreamOf([`event: ${name}\ndata: {}\n\n`]), (d) => drops.push({ ...d }), () => SEEN));
      expect(out).not.toContain("unavailable");
      expect(drops.at(-1)).toMatchObject({ unknown_type: 1 });
    }
  });
  it("reads the cursor by the one pattern the browser reads it with: fifteen digits, no more", () => {
    const raw = (id: string, event: string, doc: unknown) => ({ kind: "event" as const, id, event, data: JSON.stringify(doc) });
    expect(trimEvent(raw("o123456789012345;s1", "snapshot", snapshot()), SEEN).ok).toBe(true);
    expect(trimEvent(raw("o1234567890123456;s1", "snapshot", snapshot()), SEEN)).toMatchObject({ ok: false });
  });
  it("reads a multi-byte character cut across two chunks", async () => {
    const bytes = enc.encode(frame("o5;s1", "order", order({ raw: JSON.stringify({ note: "é–ok" }) })));
    const cut = bytes.indexOf(0xc3) + 1;
    const out = await readAll(relayStream(upstreamOf([bytes.slice(0, cut), bytes.slice(cut)]), undefined, () => SEEN));
    expect(out).toBe(`id: o5;s1\nevent: order\ndata: ${sent()}\n\n`);
  });
  it("reads from the api only when the browser asks for more", async () => {
    let pulls = 0;
    const s = relayStream(upstreamOf(Array.from({ length: 50 }, () => good), { onPull: () => (pulls += 1), keepOpen: true }));
    const r = s.getReader();
    await r.read();
    await new Promise((done) => setTimeout(done, 20));
    expect(pulls).toBeLessThanOrEqual(3);
    await r.cancel();
  });
  it("closes the api's stream when the browser goes away", async () => {
    let cancelled = 0;
    const ends: boolean[] = [];
    const s = relayStream(upstreamOf([good], { onCancel: () => (cancelled += 1), keepOpen: true }), (_d, ended) => ends.push(ended));
    const r = s.getReader();
    await r.read();
    await r.cancel();
    expect(cancelled).toBe(1);
    expect(ends).toEqual([true]);
  });
  it("ends quietly when the api's stream breaks", async () => {
    let n = 0;
    const broken = new ReadableStream<Uint8Array>({
      pull(c) {
        if (n++ === 0) c.enqueue(enc.encode(good));
        else c.error(new Error("socket gone"));
      },
    }, { highWaterMark: 0 });
    expect(await readAll(relayStream(broken, undefined, () => SEEN))).toBe(`id: o5;s1\nevent: order\ndata: ${sent()}\n\n`);
  });
  it("counts an oversized event as dropped", async () => {
    const drops: DropCounts[] = [];
    const out = await readAll(relayStream(upstreamOf([`id: o1;s1\nevent: order\ndata: ${"x".repeat(MAX_EVENT_CHARS + 1)}\n\n`, good]), (d) => drops.push({ ...d }), () => SEEN));
    expect(out).toBe(`event: gap\ndata: {"seen":${SEEN}}\n\nid: o5;s1\nevent: order\ndata: ${sent()}\n\n`);
    expect(drops.at(-1)).toMatchObject({ oversized: 1 });
  });
});
