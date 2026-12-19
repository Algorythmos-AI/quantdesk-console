import { CURSOR } from "./cursor";
import { findDenied } from "./denylist";
import { isAccountRef, isOrderEvent, isSnapshotDoc } from "./schemas";
import { ownStopsOf, stopLegOf, type OrderEvent } from "./types";

// What the browser gets of the api's event stream. The api's `/sse` carries whole order events and whole snapshot
// documents. Of an order event the relay sends on the fields the page's panels draw from, so the page can put it in
// its place (lib/live-store.ts); of a snapshot it sends on only that there is one, and the page reads the engine again.
// Each event is read, checked like every other answer of the api (its contract, the data-class denylist, the account
// label) and written again from the checked values, field by field: no line of the api's is copied to the browser, and
// no field this file does not name.

/** The most one event may hold, in characters. A snapshot of a busy desk is a few hundred thousand. */
export const MAX_EVENT_CHARS = 2_097_152;

export type SseItem = { kind: "event"; id: string | null; event: string | null; data: string } | { kind: "comment" };

/**
 * Reads server-sent events from text that arrives in pieces. A line ends with LF, CRLF or CR, wherever the pieces are
 * cut. It holds at most MAX_EVENT_CHARS: an event that grows past that, or a line that never ends, is dropped as it
 * arrives, counted in `oversized`, and reading starts again after the next blank line.
 */
export class SseParser {
  oversized = 0;
  private line = "";
  private id: string | null = null;
  private event: string | null = null;
  private data: string[] = [];
  private size = 0;
  private afterCr = false;
  private discarding = false;
  private lineSeen = false;

  /** Characters held now. */
  get held(): number {
    return this.size;
  }

  push(text: string): SseItem[] {
    const out: SseItem[] = [];
    let i = 0;
    while (i < text.length) {
      if (this.afterCr) {
        this.afterCr = false;
        if (text[i] === "\n") {
          i += 1;
          continue;
        }
      }
      let end = i;
      while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end += 1;
      if (end > i) this.take(text.slice(i, end));
      if (end === text.length) break;
      if (text[end] === "\r") this.afterCr = true;
      this.endLine(out);
      i = end + 1;
    }
    return out;
  }

  private take(part: string): void {
    this.lineSeen = true;
    if (this.discarding) return;
    if (this.size + part.length > MAX_EVENT_CHARS) {
      this.drop();
      return;
    }
    this.size += part.length;
    this.line += part;
  }

  private drop(): void {
    this.oversized += 1;
    this.discarding = true;
    this.reset();
  }

  private reset(): void {
    this.line = "";
    this.id = null;
    this.event = null;
    this.data = [];
    this.size = 0;
  }

  private endLine(out: SseItem[]): void {
    const blank = !this.lineSeen;
    this.lineSeen = false;
    if (this.discarding) {
      if (blank) this.discarding = false;
      return;
    }
    const line = this.line;
    this.line = "";
    if (blank) {
      // An event with no `data` line is not dispatched, as the SSE specification has it. So an `event: unavailable`
      // of the api's that carries no `data:` is never seen by the relay: the relay sends nothing for it, and the
      // browser connects again after its own default wait, not after the outage frame's `retry`.
      if (this.data.length > 0) out.push({ kind: "event", id: this.id, event: this.event, data: this.data.join("\n") });
      this.reset();
      return;
    }
    if (line.startsWith(":")) {
      this.size -= line.length;
      out.push({ kind: "comment" });
      return;
    }
    const colon = line.indexOf(":");
    const name = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(line[colon + 1] === " " ? colon + 2 : colon + 1);
    if (name === "data") this.data.push(value);
    else if (name === "id") this.id = value;
    else if (name === "event") this.event = value;
    else this.size -= line.length; // a field this reader does not know (`retry` among them): not kept
  }
}

export type DropReason = "oversized" | "unknown_type" | "bad_id" | "bad_json" | "denied" | "account_ref" | "invalid";
export type DropCounts = Record<DropReason, number>;
export const noDrops = (): DropCounts => ({ oversized: 0, unknown_type: 0, bad_id: 0, bad_json: 0, denied: 0, account_ref: 0, invalid: 0 });

type Doc = Record<string, unknown>;

/** A time of the api's, written again by this console; null when it is not a time. */
function time(v: unknown): string | null {
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * What is sent on of each type of event, after its document has been checked: the fields the page reads, and no
 * other. A type that is not in this table is not sent on at all.
 */
const FORWARD: Record<string, { fits: (doc: Doc) => boolean; keep: (doc: Doc, now: number, own: Set<string>) => Record<string, unknown> | null }> = {
  order: {
    fits: isOrderEvent,
    // The fields the page's panels draw from (lib/types.ts, OrderFacts), each checked by the contract: no broker id,
    // no broker status, no raw text, no account label. `seen` is this console's clock when it sent the event on.
    // `own`: the trades' stops this stream has named so far (a protected row seen before the stream opened is not in
    // it, so that stop's fill is sent with no stop mark and drawn as unknown until the page reads it again).
    keep: (d, now, own) => {
      const at = time(d.ts);
      if (at === null) return null;
      const e = d as unknown as OrderEvent;
      ownStopsOf([e], own);
      const order = { event: d.event, seq: d.seq, intent_id: d.intent_id, engine: d.engine, client_order_id: d.client_order_id, qty_filled: d.qty_filled, avg_price: d.avg_price, reason_code: d.reason_code, ts: at, ...(Array.isArray(d.reason_codes) ? { reason_codes: [...(d.reason_codes as string[])] } : {}), ...(stopLegOf(e, own) ? { stop_leg: true } : {}) };
      return { at, engine: d.engine, seen: now, order };
    },
  },
  snapshot: {
    fits: isSnapshotDoc,
    // Only that there is one, and when: the page reads the engine again. `seen` as for an order event.
    keep: (d, now) => {
      const at = time(d.as_of);
      return at === null ? null : { at, seen: now };
    },
  },
};


/** One event of the api's, as the browser gets it: a frame built here from checked values, or the reason it is dropped. */
export function trimEvent(raw: { id: string | null; event: string | null; data: string }, now: number = Date.now(), own: Set<string> = new Set()): { ok: true; frame: string } | { ok: false; why: DropReason } {
  // The type sent on is this table's own key, found by comparing: the api's text for it is never written out.
  const type = Object.keys(FORWARD).find((k) => k === raw.event);
  const rule = type === undefined ? undefined : FORWARD[type];
  if (type === undefined || !rule) return { ok: false, why: "unknown_type" };
  const cur = CURSOR.exec(raw.id ?? "");
  if (!cur) return { ok: false, why: "bad_id" };
  let doc: unknown;
  try {
    doc = JSON.parse(raw.data);
  } catch {
    return { ok: false, why: "bad_json" };
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) return { ok: false, why: "bad_json" };
  const d = doc as Doc;
  if (findDenied(d).length > 0) return { ok: false, why: "denied" };
  if (typeof d.account_ref === "string" && !isAccountRef(d.account_ref)) return { ok: false, why: "account_ref" };
  if (!rule.fits(d) || !isAccountRef(d.account_ref)) return { ok: false, why: "invalid" };
  const kept = rule.keep(d, now, own);
  if (kept === null) return { ok: false, why: "invalid" };
  // The cursor is written from its two numbers and the type from this file's own table.
  const id = `o${BigInt(cur[1]!).toString()};s${BigInt(cur[2]!).toString()}`;
  return { ok: true, frame: `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(kept)}\n\n` };
}

/**
 * What the relay sends for each comment of the api's (its first line and its keep-alives): this console's own event,
 * never the api's text. It is an event and not a comment so that the page can hear it: a stream that is open and says
 * nothing is not up (components/client/live-link.tsx). It carries the console's clock, as every event does, so the
 * page knows which of its draws were read before the stream was up.
 */
export const beat = (now: number): string => `event: beat\ndata: {"seen":${now}}\n\n`;

/**
 * What the relay sends for an event it does not send on: this console's own notice that something is missing, with
 * the dropped event's cursor when it had one (two numbers, written out from this file's own pattern) and the
 * console's clock. The page then reads again what it shows, and says that not every event is shown. It is also a
 * word from the stream: a run of events that are all dropped must not read as a stream that has gone silent.
 *
 * At most one is sent every GAP_EVERY_MS. One held back is sent with the last dropped cursor before the next thing
 * the relay sends, and before the stream ends: the last drop is never left untold.
 */
export const gap = (now: number, id: string | null): string => `${id === null ? "" : `id: ${id}\n`}event: gap\ndata: {"seen":${now}}\n\n`;
export const GAP_EVERY_MS = 1000;

/**
 * What the browser gets when the live updates cannot be served: the page is fine, only its updates are paused. The
 * page hears the event and says so (components/client/live-link.tsx), and the browser connects again after `retry`
 * milliseconds, not at once. The stream route sends it when the api's stream cannot be opened, and the relay sends
 * it when the api opens its stream and says the same itself: one frame, written here, never the api's text.
 */
export const OUTAGE_FRAME = "retry: 10000\nevent: unavailable\ndata: {}\n\n";
/** The api's name for its own outage event. Whatever else that event carries is not read. */
const OUTAGE_EVENT = "unavailable";

/** A dropped event's cursor, as this file writes one; null when it had none that fits. */
function cursorOf(id: string | null): string | null {
  const cur = CURSOR.exec(id ?? "");
  return cur ? `o${BigInt(cur[1]!).toString()};s${BigInt(cur[2]!).toString()}` : null;
}

/**
 * The api's stream as the browser gets it. It reads from the api only when the browser has taken what was sent (so a
 * slow browser slows the read, and nothing piles up here), holds one event at a time, and closes the api's stream
 * when the browser goes away. `onDrop` is told the counts so far each time an event is dropped, and once more, with
 * `ended` true, when the stream is over: counts only.
 *
 * When the api says its stream cannot be served (its `unavailable` event), the relay sends the console's own outage
 * frame and ends there: nothing of the api's event is sent on, it is not a dropped event, and nothing after it is
 * read. The browser then waits the frame's `retry` before it connects again.
 */
export function relayStream(upstream: ReadableStream<Uint8Array>, onDrop?: (counts: DropCounts, ended: boolean) => void, now: () => number = Date.now): ReadableStream<Uint8Array> {
  const reader = upstream.getReader();
  const parser = new SseParser();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const counts = noDrops();
  const own = new Set<string>(); // the trades' stops named so far on this stream (lib/types.ts ownStopsOf)
  let ended = false;
  let gapAt = -Infinity;
  /** A drop not yet told: the cursor of the last one. */
  let owed: { id: string | null } | null = null;
  const dropped = (why: DropReason, n = 1) => {
    counts[why] += n;
    onDrop?.(counts, false);
  };
  /** The notice a drop is owed now, or null when one was sent within the last second: it is then held (`owed`). */
  const dropGap = (id: string | null): string | null => {
    const t = now();
    if (t - gapAt < GAP_EVERY_MS) {
      owed = { id: id ?? owed?.id ?? null };
      return null;
    }
    gapAt = t;
    owed = null;
    return gap(t, id);
  };
  /** The notice held back, if any: sent before whatever is sent next. */
  const heldGap = (): string | null => {
    if (owed === null) return null;
    const g = gap((gapAt = now()), owed.id);
    owed = null;
    return g;
  };
  const end = () => {
    if (ended) return;
    ended = true;
    onDrop?.(counts, true);
  };
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        // Read until there is something to send: the browser asked for more, and an event that is dropped sends nothing.
        for (;;) {
          let chunk: ReadableStreamReadResult<Uint8Array>;
          try {
            chunk = await reader.read();
          } catch {
            chunk = { done: true, value: undefined };
          }
          if (ended) return;
          if (chunk.done) {
            const g = heldGap();
            if (g !== null) controller.enqueue(encoder.encode(g));
            end();
            controller.close();
            return;
          }
          const before = parser.oversized;
          let sent = false;
          for (const item of parser.push(decoder.decode(chunk.value, { stream: true }))) {
            if (item.kind === "comment") {
              const g = heldGap();
              controller.enqueue(encoder.encode(`${g ?? ""}${beat(now())}`));
              sent = true;
              continue;
            }
            if (item.event === OUTAGE_EVENT) {
              const g = heldGap();
              controller.enqueue(encoder.encode(`${g ?? ""}${OUTAGE_FRAME}`));
              if (parser.oversized > before) dropped("oversized", parser.oversized - before);
              end();
              controller.close();
              await reader.cancel().catch(() => undefined);
              return;
            }
            const r = trimEvent(item, now(), own);
            if (r.ok) {
              const g = heldGap();
              controller.enqueue(encoder.encode(`${g ?? ""}${r.frame}`));
              sent = true;
              continue;
            }
            dropped(r.why);
            const b = dropGap(cursorOf(item.id));
            if (b !== null) {
              controller.enqueue(encoder.encode(b));
              sent = true;
            }
          }
          if (parser.oversized > before) {
            dropped("oversized", parser.oversized - before);
            const b = dropGap(null);
            if (b !== null) {
              controller.enqueue(encoder.encode(b));
              sent = true;
            }
          }
          if (sent) return;
        }
      },
      async cancel() {
        end();
        await reader.cancel().catch(() => undefined);
      },
    },
    { highWaterMark: 0 },
  );
}
