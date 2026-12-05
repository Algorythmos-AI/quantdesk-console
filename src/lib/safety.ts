// Ported from trading-lab-research@96b66c09 dashboard/src/lib/safety-tiles.ts (safetyView, killTile, latchTile, the overall word); changes: the sources are quantdesk-api's control state and per-engine snapshots, kill states 1/2/3 and the arming window replace the file/latch blocks, the two copies of a fact are cross-checked, and an unreadable kill file counts as in force.
import { freshnessOf, isStale, type Freshness } from "./freshness";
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
}

export interface SourceStamp {
  key: string;
  label: string;
  state: "read" | "unreadable" | "no_data";
  fresh: Freshness | null;
  stale: boolean;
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

function killTile(key: string, label: string, f: KillFile | null, snapKill: number | null): SafetyTile {
  if (f === null) {
    return { key, kind: "kill", label, on: null, word: "Unknown", tone: "warn", detail: "The control state could not be read, so this kill is not known.", source: "control", stale: false, conflict: false };
  }
  const on = inForce(f);
  const state = f.unreadable ? 1 : (f.state ?? 0);
  const conflict = snapKill !== null && (snapKill > 0) !== on;
  return {
    key,
    kind: "kill",
    label,
    on: conflict ? null : on,
    word: conflict ? "In dispute" : on ? `On, state ${state}` : "Off",
    tone: conflict ? "warn" : on ? "bad" : "good",
    detail: conflict
      ? "The control state and the engine's snapshot disagree."
      : on
        ? f.unreadable
          ? "The kill file could not be read: treated as on (no entries)."
          : `${KILL_WORDS[state] ?? "In force"}; exits are still managed.`
        : null,
    source: "control",
    stale: false,
    conflict,
  };
}

export function safetyView(input: SafetyInput): SafetyView {
  const { control, snapshots, now } = input;
  const c = control.ok ? control.data : null;
  const tiles: SafetyTile[] = [];
  const sources: SourceStamp[] = [];

  // The control state is read live from the api's own files and ledger on every request: its age is zero when it answers.
  sources.push({ key: "control", label: "Control state", state: c ? "read" : "unreadable", fresh: c ? { state: "fresh", ageS: 0 } : null, stale: false });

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
    const t = killTile(`kill-${e}`, `${label(e)} kill`, kf, snap ? snap.state.kill_state : null);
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
    sources.push({ key: `snap-${e}`, label: `${label(e)} snapshot`, state: snap ? "read" : missing ? "no_data" : "unreadable", fresh: f, stale });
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
    tiles.push({
      key: `latch-${e}`,
      kind: "latch",
      label: `${label(e)} latch`,
      on: latched,
      word: latched ? "Latched" : stale ? "Clear, but late" : "Clear",
      tone: latched ? "bad" : stale ? "warn" : "good",
      detail: latched ? `Codes: ${snap.state.latches.join(", ")}` : stale ? "The snapshot is late: this may no longer hold." : null,
      source: "snapshot",
      stale,
      conflict: false,
    });
  }

  const onCount = tiles.filter((t) => t.kind !== "arm" && t.on === true).length;
  const unknownCount = tiles.filter((t) => t.on === null).length;
  const anyStale = sources.some((s) => s.stale) || tiles.some((t) => t.stale);
  return {
    tiles,
    sources,
    onCount,
    unknownCount,
    overall: onCount > 0 ? "on" : unknownCount > 0 || sources.some((s) => s.state !== "read") ? "unknown" : anyStale ? "stale" : "clear",
  };
}

/** "gap_hunter" → "Gap Hunter". */
export function label(engine: string): string {
  return engine.split("_").map((p) => (p ? p[0]!.toUpperCase() + p.slice(1) : p)).join(" ");
}
