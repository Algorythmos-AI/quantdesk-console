// Ported from trading-lab-research@96b66c09 dashboard/src/lib/safety-tiles.ts (safetyView, killTile, latchTile, the overall word); changes: the sources are quantdesk-api's control state and per-engine snapshots, kill states 1/2/3 and the arming window replace the file/latch blocks, the two copies of a fact are cross-checked, and an unreadable kill file counts as in force.
import { agedBy, freshnessOf, isStale, SNAPSHOT_LATE_AFTER_S, type Freshness } from "./freshness";
import type { ControlState, KillFile, SnapshotRow } from "./types";

export type Tone = "good" | "warn" | "bad" | "info" | "neutral";
export type SwitchKind = "arm" | "kill" | "latch";

export interface SafetyTile {
  key: string;
  kind: SwitchKind;
  label: string;
  /** true = on (kill or latch in force, or armed), false = off, null = not sent or in dispute. */
  on: boolean | null;
  /** The headline word: "Armed", "Not armed", "Off", "On", "Latched", "Clear", "No snapshot yet", "Unknown". Never colour alone. */
  word: string;
  tone: Tone;
  detail: string | null;
  source: "control" | "snapshot";
  /** The source of this tile is late, so its answer may no longer hold. */
  stale: boolean;
  /** Control and the snapshot say different things about this switch. */
  conflict: boolean;
  /**
   * For a kill in dispute where the control state says on: the tile to show once the snapshot that disputes it is
   * late. A late snapshot's "off" is an old answer, so it no longer disputes a kill the control state holds on.
   */
  whenSnapshotLate?: SafetyTile;
}

export interface SourceStamp {
  key: string;
  label: string;
  state: "read" | "unreadable" | "no_data";
  fresh: Freshness | null;
  stale: boolean;
  /** The age past which this source is late. */
  lateAfterS: number;
}

export interface SafetyView {
  tiles: SafetyTile[];
  sources: SourceStamp[];
  onCount: number;
  unknownCount: number;
  /** The panel's one word: any kill or latch on; else any not sent or in dispute; else any source late; else all clear. */
  overall: "on" | "unknown" | "stale" | "clear";
}

/** A failed read; `missing` is the api's own "none sent yet" answer (e.g. NO_SNAPSHOT), which is not a failure. */
export type Read<T> = { ok: true; data: T } | { ok: false; missing?: boolean };

export interface SafetyInput {
  control: Read<ControlState>;
  /** Per engine: its snapshot rows, or a failed read. */
  snapshots: Record<string, Read<{ rows: SnapshotRow[] }>>;
  /** The engines to show when control cannot say. */
  engines: string[];
  now: Date;
}

const KILL_WORDS: Record<number, string> = { 1: "No entries", 2: "Cancelling orders", 3: "Flattening" };

function inForce(f: KillFile): boolean {
  return f.unreadable || (f.state !== null && f.state > 0);
}

/**
 * The control state is read from the api on every page draw, so its own `as_of` is normally a moment old. Past this
 * it is late, as a snapshot is: an answer that old is not the present state.
 */
export const CONTROL_LATE_AFTER_S = 30;
/** How far ahead of the console's clock the api's `as_of` may be and still count as "now" (two clocks on one host). */
export const CONTROL_CLOCK_SLACK_S = 5;

/**
 * How old the control document is, from its own `as_of`. A time that cannot be read, or one further in the future
 * than the slack, is unknown: an age is not guessed.
 */
export function controlFreshness(asOf: string, now: Date): Freshness {
  const t = Date.parse(asOf);
  if (!Number.isFinite(t)) return { state: "unknown", ageS: null };
  const age = (now.getTime() - t) / 1000;
  if (age < -CONTROL_CLOCK_SLACK_S) return { state: "unknown", ageS: null };
  return freshnessOf({ ageS: Math.max(0, age), lateAfterS: CONTROL_LATE_AFTER_S });
}

const sentence = (detail: string | null, more: string) => (detail ? `${detail.replace(/\.$/, "")}. ${more}` : more);

/**
 * A tile whose source has gone late. A kill or latch that is on stays on. Anything else (off, clear, armed, not armed)
 * keeps its word and adds "but late" in the warning tone: it may no longer hold. A tile that is already unknown or in
 * dispute is left as it is.
 */
function lateTile(t: SafetyTile, what: string, ageUnknown = false): SafetyTile {
  if (t.stale) return t;
  if (t.on === null) return t;
  if (t.on && t.kind !== "arm") return { ...t, stale: true };
  // an age that is not known is guarded as a late one, and said as what it is
  const [tail, why] = ageUnknown ? ["age not known", `The ${what} carries no age that can be read`] : ["late", `The ${what} is late`];
  return { ...t, word: `${t.word}, but ${tail}`, tone: "warn", detail: sentence(t.detail, `${why}: this may no longer hold.`), stale: true };
}

/** A tile read from a control document whose age is not known: its answer is not known to be current. */
function undatedTile(t: SafetyTile): SafetyTile {
  if (t.on === null) return t;
  if (t.on && t.kind !== "arm") return { ...t, stale: true };
  return { ...t, on: null, word: `${t.word}, age unknown`, tone: "warn", detail: sentence(t.detail, "The control state carries no usable time, so it is not known how old this is."), stale: true };
}

const sourceKeyOf = (t: SafetyTile): string => (t.source === "control" ? "control" : `snap-${t.key.replace(/^latch-/, "")}`);

function overallOf(tiles: SafetyTile[], sources: SourceStamp[]): Pick<SafetyView, "onCount" | "unknownCount" | "overall"> {
  const onCount = tiles.filter((t) => t.kind !== "arm" && t.on === true).length;
  const unknownCount = tiles.filter((t) => t.on === null).length;
  const anyStale = sources.some((s) => s.stale) || tiles.some((t) => t.stale);
  const notKnown = unknownCount > 0 || sources.some((s) => s.state !== "read" || s.fresh?.state === "unknown");
  return { onCount, unknownCount, overall: onCount > 0 ? "on" : notKnown ? "unknown" : anyStale ? "stale" : "clear" };
}

/**
 * One kill switch. The control state is the source; a fresh snapshot that says otherwise puts the tile in dispute. A
 * late snapshot is not a witness against a kill that is on (`snapLate`): its "off" is from before, and "a switch is
 * on" must win. A late snapshot that says on while the control state says off still disputes it: off is never
 * vouched for over a doubt.
 */
function killTile(key: string, label: string, f: KillFile | null, snapKill: number | null, snapLate = false): SafetyTile {
  if (f === null) {
    return { key, kind: "kill", label, on: null, word: "Unknown", tone: "warn", detail: "The control state could not be read, so this kill is not known.", source: "control", stale: false, conflict: false };
  }
  const on = inForce(f);
  const state = f.unreadable ? 1 : (f.state ?? 0);
  const held: SafetyTile = {
    key,
    kind: "kill",
    label,
    on,
    word: on ? `On, state ${state}` : "Off",
    tone: on ? "bad" : "good",
    detail: on ? (f.unreadable ? "The kill file could not be read: treated as on (no entries)." : `${KILL_WORDS[state] ?? "In force"}; exits are still managed.`) : null,
    source: "control",
    stale: false,
    conflict: false,
  };
  const differs = snapKill !== null && (snapKill > 0) !== on;
  if (!differs || (on && snapLate)) return held;
  const disputed: SafetyTile = { ...held, on: null, word: "In dispute", tone: "warn", detail: "The control state and the engine's snapshot disagree.", conflict: true };
  return on ? { ...disputed, whenSnapshotLate: held } : disputed;
}

export function safetyView(input: SafetyInput): SafetyView {
  const { control, snapshots, now } = input;
  const c = control.ok ? control.data : null;
  const tiles: SafetyTile[] = [];
  const sources: SourceStamp[] = [];

  // The control state's age is the api document's own `as_of` against the time of this draw: an old answer (a cache
  // or a proxy in the way, a stalled api) is late or unknown, never current.
  const cf = c ? controlFreshness(c.as_of, now) : null;
  sources.push({ key: "control", label: "Control state", state: c ? "read" : "unreadable", fresh: cf, stale: cf ? isStale(cf) : false, lateAfterS: CONTROL_LATE_AFTER_S });

  const engines = c ? Object.keys(c.kill.engines).sort() : [...input.engines].sort();
  const snapOf = (e: string): SnapshotRow | null => {
    const r = snapshots[e];
    return r && r.ok && r.data.rows.length > 0 ? r.data.rows[0]! : null;
  };

  // Arming, per account.
  if (c) {
    for (const a of c.arms) {
      const expires = a.record ? Date.parse(a.record.expires_at) : NaN;
      const live = a.armed && Number.isFinite(expires) && expires > now.getTime();
      const snaps = engines.map(snapOf).filter((s): s is SnapshotRow => s !== null && s.account_ref === a.account_ref);
      const conflict = snaps.some((s) => s.state.armed !== live);
      tiles.push({
        key: `arm-${a.account_ref}`,
        kind: "arm",
        label: `Arming, ${a.account_ref}`,
        on: conflict ? null : live,
        word: conflict ? "In dispute" : live ? "Armed" : "Not armed",
        tone: conflict ? "warn" : live ? "info" : "neutral",
        detail: conflict
          ? "The control state and the engine's snapshot disagree."
          : live && a.record
            ? `Until ${a.record.expires_at}`
            : a.armed
              ? "The arming window has ended."
              : "Trading is off until the owner arms it.",
        source: "control",
        stale: false,
        conflict,
      });
    }
    if (c.arms.length === 0) tiles.push({ key: "arm-none", kind: "arm", label: "Arming", on: null, word: "No account", tone: "neutral", detail: "The api lists no account to arm.", source: "control", stale: false, conflict: false });
  } else {
    tiles.push({ key: "arm-unknown", kind: "arm", label: "Arming", on: null, word: "Unknown", tone: "warn", detail: "The control state could not be read, so arming is not known.", source: "control", stale: false, conflict: false });
  }

  // The root kill covers every engine (#709).
  tiles.push(killTile("kill-root", "Root kill (every engine)", c ? c.kill.root : null, null));

  for (const e of engines) {
    const snap = snapOf(e);
    const kf = c ? (c.kill.engines[e] ?? null) : null;
    const t = killTile(`kill-${e}`, `${label(e)} kill`, kf, snap ? snap.state.kill_state : null, snap ? isStale(freshnessOf({ ageS: snap.age_s, stale: snap.stale })) : false);
    if (c && c.kill.root.state !== null && inForce(c.kill.root) && t.on === false) t.detail = "Its own file is off, but the root kill stops it too.";
    tiles.push(t);
  }

  // Latches, from each engine's snapshot.
  for (const e of engines) {
    const snap = snapOf(e);
    const r = snapshots[e];
    const f = snap ? freshnessOf({ ageS: snap.age_s, stale: snap.stale }) : null;
    const stale = f ? isStale(f) : false;
    const missing = !snap && (!r || (r.ok ? true : r.missing === true));
    sources.push({ key: `snap-${e}`, label: `${label(e)} snapshot`, state: snap ? "read" : missing ? "no_data" : "unreadable", fresh: f, stale, lateAfterS: SNAPSHOT_LATE_AFTER_S });
    if (!snap) {
      // Never "clear" without a snapshot: the latch is not known. Said as "none sent yet" or "unreadable", with why.
      tiles.push({
        key: `latch-${e}`,
        kind: "latch",
        label: `${label(e)} latch`,
        on: null,
        word: missing ? "No snapshot yet" : "Unknown",
        tone: missing ? "neutral" : "warn",
        detail: missing ? "Execution has sent no snapshot for this engine, so its latches are not known." : "The snapshot could not be read, so its latches are not known.",
        source: "snapshot",
        stale: false,
        conflict: false,
      });
      continue;
    }
    const latched = snap.state.latches.length > 0;
    const t: SafetyTile = { key: `latch-${e}`, kind: "latch", label: `${label(e)} latch`, on: latched, word: latched ? "Latched" : "Clear", tone: latched ? "bad" : "good", detail: latched ? `Codes: ${snap.state.latches.join(", ")}` : null, source: "snapshot", stale: false, conflict: false };
    tiles.push(stale ? lateTile(t, "snapshot", f?.state === "unknown") : t);
  }

  // What control says is only as current as the control document itself.
  const dated = cf === null || cf.state === "fresh" ? tiles : tiles.map((t) => (t.source !== "control" ? t : cf.state === "unknown" ? undatedTile(t) : lateTile(t, "control state")));
  return { tiles: dated, sources, ...overallOf(dated, sources) };
}

/**
 * The same view `elapsedS` seconds after the server drew it, with nothing new heard since. Every source is that much
 * older; one that has passed its limit is late, its tiles say so, and the panel's word is no longer "all clear". The
 * browser applies it on each tick, so the panel does not wait for the next redraw to stop vouching for an old source.
 */
export function ageSafetyView(view: SafetyView, elapsedS: number): SafetyView {
  if (!(elapsedS > 0)) return view;
  const newlyLate = new Set<string>();
  const sources = view.sources.map((s) => {
    if (!s.fresh) return s;
    const fresh = agedBy(s.fresh, elapsedS, s.lateAfterS);
    const stale = isStale(fresh);
    if (stale && !s.stale) newlyLate.add(s.key);
    return { ...s, fresh, stale };
  });
  const lateNow = new Set(sources.filter((x) => x.stale).map((x) => x.key));
  const tiles = view.tiles.map((t) => {
    // A snapshot that has gone late no longer disputes a kill the control state holds on.
    const held = t.whenSnapshotLate && lateNow.has(`snap-${t.key.replace(/^kill-/, "")}`) ? t.whenSnapshotLate : null;
    const x = held ?? t;
    const late = newlyLate.has(sourceKeyOf(x)) || (held !== null && lateNow.has(sourceKeyOf(x)));
    return late ? lateTile(x, x.source === "control" ? "control state" : "snapshot") : x;
  });
  return { tiles, sources, ...overallOf(tiles, sources) };
}

/** "gap_hunter" → "Gap Hunter". */
export function label(engine: string): string {
  return engine.split("_").map((p) => (p ? p[0]!.toUpperCase() + p.slice(1) : p)).join(" ");
}
