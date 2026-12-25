// Ported from trading-lab-research@96b66c09 dashboard/src/lib/safety-tiles.ts (safetyView, killTile, latchTile, the overall word); changes: the sources are quantdesk-api's control state and per-engine snapshots, kill states 1/2/3 and the arming window replace the file/latch blocks, the two copies of a fact are cross-checked, and an unreadable kill file counts as in force.
import { agedBy, freshnessOf, isStale, SNAPSHOT_LATE_AFTER_S, type Freshness } from "./freshness";
import { EXEC_LIMITS } from "./exec-limits";
import { nyStamp } from "./ny";
import type { ArmRecord, ControlState, KillFile, SnapshotRow } from "./types";

export type Tone = "good" | "warn" | "bad" | "info" | "neutral";
/** "protect" is not a switch: a tile of positions whose stop at the broker is missing or not confirmed, drawn only then. */
export type SwitchKind = "arm" | "kill" | "latch" | "protect";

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
   * Execution holds this engine's new entries by itself, with no kill set (`on` is false: no switch is on). It is never
   * an all-clear. On a kill tile it rests on two sources: the control state (no kill file) and the snapshot (the hold).
   * On a latch tile it is one of execution's pauses (`entries_off_codes`), from the snapshot alone.
   */
  held?: boolean;
  /**
   * Execution's own health for this engine is not ok (`health.status` degraded or down, or `health.codes` set: a
   * reconcile mismatch such as an unknown position). No switch is on, but it is never an all-clear.
   */
  degraded?: boolean;
  /** Positions of this row not fully protected at the broker, by the snapshot's own words. Never an all-clear. */
  unprotected?: number;
  /** Of those, the ones with a stop on record: it may cover only a part, or be gone. */
  partly?: number;
  /** Positions the broker holds that no engine lists (delivered shares, a stray one): their stop is not known here. */
  unlisted?: number;
  /** Execution has confirmed a position it cannot account for: not taken for one just closed, and not waited out. */
  strayConfirmed?: boolean;
  /** The sources a tile drawn from several rows rests on (`SourceStamp.key`): it is late when any of them is. */
  restsOn?: string[];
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
  heldCount: number;
  /** A hold on an armed account while the market is open, or not known to be closed: it is missing trades. */
  heldUrgent: boolean;
  /** Positions not fully protected at the broker, over every account's row. */
  unprotectedCount: number;
  /** Of those, the ones with a stop on record: it may cover only a part, or be gone. */
  partlyCount: number;
  /** Positions the broker holds that no engine lists, over every account. */
  unlistedCount: number;
  /** Those positions are the only thing not known: every source was read. One may still be late, held or degraded. */
  onlyUnlisted: boolean;
  /** Those positions are from a source that is late: what was last heard, not what is so now. */
  unlistedLate: boolean;
  /** Execution has confirmed a position it cannot account for on such an account. */
  strayConfirmed: boolean;
  /** The positions not fully protected are from a source that is late: what was last heard, not what is so now. */
  unprotectedLate: boolean;
  /** Every switch reads off from a fresh source: what "all clear" says of the switches, whatever the positions are. */
  switchesClear: boolean;
  /**
   * The panel's one word: any kill or latch on; else any position not fully protected at the broker; else any not
   * sent, in dispute or not confirmed, or held at the broker and listed by no engine; else any source late; else entries held by execution;
   * else all clear.
   */
  overall: "on" | "unprotected" | "unknown" | "degraded" | "stale" | "held" | "clear";
}

/** A failed read; `missing` is the api's own "none sent yet" answer (e.g. NO_SNAPSHOT), which is not a failure. */
export type Read<T> = { ok: true; data: T } | { ok: false; missing?: boolean };

export interface SafetyInput {
  control: Read<ControlState>;
  /**
   * Per engine: its snapshot rows, one per account, and how many rows could not be read (`skipped`), or a failed read.
   * Every row counts: a kill, a latch or an arming on any account is said, and a row that could not be read makes the
   * verdict unknown.
   */
  snapshots: Record<string, Read<{ rows: SnapshotRow[]; skipped?: number }>>;
  /** The engines to show when control cannot say. */
  engines: string[];
  now: Date;
  /** Whether the market is open now, by the session calendar; null when the calendar could not be read (taken as open). */
  market?: "open" | "closed" | null;
}

const KILL_WORDS: Record<number, string> = { 1: "No entries", 2: "Cancelling orders", 3: "Flattening" };

function inForce(f: KillFile): boolean {
  return f.unreadable || (f.state !== null && f.state > 0);
}

/**
 * The kill file that covers one engine: the api's per-engine reading, which already takes the larger of the root and
 * the engine file; the root alone for an engine the control state does not list. Null when control could not be read.
 */
/** control@1 disarm reason codes in words (the code itself is shown for any other). */
const DISARM_WHY: Record<string, string> = {
  OWNER: "by the owner",
  LATCH: "by execution: a latch tripped (the latch tile says which)",
  JOURNAL_FAILURE: "by execution: its journal failed",
  RECONCILE_MISMATCH: "by execution: the broker and the journal disagree",
  CLOCK_SKEW: "by execution: its clock is off",
  ENTITLEMENT_LOST: "by execution: market data entitlement lost",
  CONTRACT_MISMATCH: "by execution: a contract mismatch",
};

export function killFileOf(c: ControlState | null, engine: string): KillFile | null {
  if (!c) return null;
  return c.kill.engines[engine] ?? c.kill.root;
}

/**
 * What one engine's kill is, from the control state's file and the engine's newest snapshot.
 *
 * Execution reports kill state 1 for an engine by itself, with no kill file, when the engine's heartbeat is older than
 * EXEC_LIMITS.heartbeatMaxS or never came, or when the market-wide halt is on or its check could not be read. That is a hold,
 * not an owner's kill: clearing a kill does not lift it. Execution never raises itself above 1, so a snapshot at 2 or
 * 3 with no file is a real dispute. A kill on file that a fresh snapshot shows as 0 is counted as on: it may have been
 * set after that snapshot was made, and the control state carries no time to tell (the tile says so).
 */
export type KillReading =
  | { kind: "unknown" }
  | { kind: "off" }
  | { kind: "on"; state: number; unreadable: boolean; unconfirmed: boolean }
  | { kind: "held"; cause: "no_heartbeat"; heartbeatS: number | null }
  | { kind: "held"; cause: "other" }
  | { kind: "dispute"; snapKill: number };

export function killReading(f: KillFile | null, snapKill: number | null, heartbeatS: number | null, snapLate: boolean): KillReading {
  if (f === null) return { kind: "unknown" };
  if (inForce(f)) {
    const state = f.unreadable ? 1 : (f.state ?? 1);
    return { kind: "on", state, unreadable: f.unreadable, unconfirmed: snapKill === 0 && !snapLate };
  }
  if (snapKill === null || snapKill <= 0) return { kind: "off" };
  if (snapKill > 1) return { kind: "dispute", snapKill };
  if (heartbeatS === null || !Number.isFinite(heartbeatS) || heartbeatS > EXEC_LIMITS.heartbeatMaxS) return { kind: "held", cause: "no_heartbeat", heartbeatS: heartbeatS !== null && Number.isFinite(heartbeatS) ? heartbeatS : null };
  return { kind: "held", cause: "other" };
}

function noHeartbeat(heartbeatS: number | null, engineName: string): string {
  return heartbeatS === null ? `No heartbeat from ${engineName} since execution started` : `No heartbeat from ${engineName} for ${Math.round(heartbeatS)} s when the snapshot was made`;
}

/**
 * The same hold in short, for the line beside an engine's kill tile: the tile says it in full (`heldWhy`), so one page
 * does not carry the whole sentence twice.
 */
export function heldBrief(r: Extract<KillReading, { kind: "held" }>, engineName: string): string {
  if (r.cause === "no_heartbeat") return `${noHeartbeat(r.heartbeatS, engineName)}, so its new entries are held. No kill is set: the kill tile says why in full.`;
  return heldWhy(r, engineName);
}

/** Why execution holds an engine's entries, in one sentence. */
export function heldWhy(r: Extract<KillReading, { kind: "held" }>, engineName: string): string {
  if (r.cause === "no_heartbeat") {
    const since = noHeartbeat(r.heartbeatS, engineName);
    return `${since}, so execution holds its new entries. No kill is set, so clearing one changes nothing: the hold lifts when the heartbeats resume, unless a market halt holds it too.`;
  }
  return "Execution holds new entries with no kill set: a market halt, a halt check it could not read, or a kill cleared after this snapshot was made.";
}

const PAUSE_WORDS: Readonly<Record<string, string>> = {
  ENTITLEMENT_LOST: "market data cannot prove its SIP and OPRA feeds",
  PAGE_LOST: "a page could be neither sent nor spooled, so the owner would not hear of the next problem",
  BROKER_CLOCK_STALE: "the broker's clock has not been read recently",
};

/**
 * Why execution pauses an engine's new entries, from the snapshot's `entries_off_codes`, in one sentence. These pauses
 * end by themselves when their cause does (unlike a latch or a disarm), but while one lasts entries are off.
 */
export function pauseWhy(codes: readonly string[]): string {
  const said = codes.map((c) => (PAUSE_WORDS[c] ? `${c}: ${PAUSE_WORDS[c]}` : c)).join("; ");
  return `Execution pauses new entries (${said}). The pause is not a kill or a latch: it lifts by itself once its cause clears.`;
}

/** The pauses a snapshot row reports, without repeats. */
export function pausesOf(row: SnapshotRow): string[] {
  return [...new Set(row.state.entries_off_codes ?? [])];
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
  // The broker's count beside what the engines list is an answer from those rows, though what it leaves is not known.
  if (t.on === null && t.restsOn) return { ...t, detail: sentence(t.detail, `The ${what} is ${ageUnknown ? "of an age not known" : "late"}: this is what was last heard.`), stale: true };
  if (t.on === null) return t;
  if (t.on && t.kind !== "arm") return { ...t, stale: true };
  // As a switch that is on: a stop last heard to be missing stays said until a newer answer says it is there.
  if (t.unprotected) return { ...t, detail: sentence(t.detail, `The ${what} is ${ageUnknown ? "of an age not known" : "late"}: this is what was last heard.`), stale: true };
  if (t.held) return { ...t, word: "Entries held, but late", tone: "warn", detail: sentence(t.detail, "The snapshot or the control state is late: this may no longer hold."), stale: true };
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

const sourceKeyOf = (t: SafetyTile): string => (t.source === "control" ? "control" : `snap-${t.key.replace(/^(latch|kill|protect)-/, "")}`);
/** Every source a tile rests on: a held tile goes late when either its snapshot or the control state does. */
const sourceKeysOf = (t: SafetyTile): string[] => t.restsOn ?? (t.held && t.kind === "kill" ? [sourceKeyOf(t), "control"] : [sourceKeyOf(t)]);

function overallOf(tiles: SafetyTile[], sources: SourceStamp[]): Pick<SafetyView, "onCount" | "unknownCount" | "heldCount" | "heldUrgent" | "unprotectedCount" | "partlyCount" | "unlistedCount" | "onlyUnlisted" | "unlistedLate" | "strayConfirmed" | "unprotectedLate" | "switchesClear" | "overall"> {
  const onCount = tiles.filter((t) => t.kind !== "arm" && t.on === true).length;
  const unknownCount = tiles.filter((t) => t.on === null).length;
  const heldTiles = tiles.filter((t) => t.held && t.on === false);
  const heldUrgent = heldTiles.some((t) => t.tone === "warn");
  const anyStale = sources.some((s) => s.stale) || tiles.some((t) => t.stale);
  const notKnown = unknownCount > 0 || sources.some((s) => s.state !== "read" || s.fresh?.state === "unknown");
  const degraded = tiles.some((t) => t.degraded);
  const bare = tiles.filter((t) => (t.unprotected ?? 0) > 0);
  const unprotectedCount = bare.reduce((n, t) => n + (t.unprotected ?? 0), 0);
  const partlyCount = bare.reduce((n, t) => n + (t.partly ?? 0), 0);
  const strays = tiles.filter((t) => (t.unlisted ?? 0) > 0);
  const unlistedCount = strays.reduce((n, t) => n + (t.unlisted ?? 0), 0);
  const onlyUnlisted = strays.length > 0 && unknownCount === strays.length && sources.every((s) => s.state === "read" && s.fresh?.state !== "unknown");
  // The switches alone, whatever is not known of a position: a source that was not read or is late is a doubt about both.
  const switchesClear = onCount === 0 && tiles.every((t) => t.kind === "protect" || t.on !== null) && sources.every((s) => s.state === "read" && s.fresh?.state !== "unknown") && !degraded && !anyStale && heldTiles.length === 0;
  const switches = onCount > 0 ? "on" : notKnown ? "unknown" : degraded ? "degraded" : anyStale ? "stale" : heldTiles.length > 0 ? "held" : "clear";
  // A position known to have no stop is worse than anything that is only not known, late or held.
  const overall = switches !== "on" && unprotectedCount > 0 ? "unprotected" : switches;
  return { unprotectedCount, partlyCount, unlistedCount, onlyUnlisted, unlistedLate: strays.some((t) => t.stale), strayConfirmed: strays.some((t) => t.strayConfirmed), unprotectedLate: bare.some((t) => t.stale), switchesClear, onCount, unknownCount, heldCount: heldTiles.length, heldUrgent, overall };
}

/**
 * One engine's kill switch (or the root, with no snapshot), drawn from `killReading`. A late snapshot is not a witness
 * against a kill that is on: its "off" is from before, and "a switch is on" must win. A late snapshot that says 2 or 3
 * while the control state says off still disputes it: off is never vouched for over a doubt. Execution's own hold is
 * neither on nor off: it is "Entries held", amber while it costs trades (`urgent`), calm otherwise.
 */
function killTile(key: string, label: string, r: KillReading, snapF: Freshness | null, urgent: boolean): SafetyTile {
  const base = { key, kind: "kill" as const, label, source: "control" as const, stale: false, conflict: false };
  switch (r.kind) {
    case "unknown":
      return { ...base, on: null, word: "Unknown", tone: "warn", detail: "The control state could not be read, so this kill is not known." };
    case "off":
      return { ...base, on: false, word: "Off", tone: "good", detail: null };
    case "on": {
      const held: SafetyTile = { ...base, on: true, word: `On, state ${r.state}`, tone: "bad", detail: r.unreadable ? "The kill file could not be read: treated as on (no entries)." : `${KILL_WORDS[r.state] ?? "In force"}; exits are still managed.` };
      if (!r.unconfirmed) return held;
      return {
        ...held,
        conflict: true,
        detail: sentence(held.detail, "Not yet confirmed by execution: its newest snapshot shows no kill. A kill set since then shows in the next one; if that one still shows none, execution has not applied it."),
        whenSnapshotLate: held,
      };
    }
    case "dispute":
      return { ...base, on: null, word: "In dispute", tone: "warn", detail: `The engine's snapshot reports kill state ${r.snapKill}, but the control state shows no kill. Execution never raises its own hold above 1.`, conflict: true };
    case "held": {
      const t: SafetyTile = { ...base, source: "snapshot", on: false, held: true, word: "Entries held", tone: urgent ? "warn" : "neutral", detail: heldWhy(r, label.replace(/ kill$/, "")) };
      return snapF && isStale(snapF) ? lateTile(t, "snapshot", snapF.state === "unknown") : t;
    }
  }
}

/**
 * Whether one position is protected at the broker, by the snapshot's own words: protected needs the flag AND at least
 * one stop id; a flag with no stop to point at is not confirmed. The one reading for every page that says it.
 */
export function protectionOf(p: { protected_at_broker: boolean; stop_order_ids: readonly string[] }): "protected" | "unconfirmed" | "bare" {
  if (!p.protected_at_broker) return "bare";
  return p.stop_order_ids.length === 0 ? "unconfirmed" : "protected";
}

/** A bare position that still names a stop: one is on record, but it is not resting for the whole position, or at all. */
const isPartly = (p: { protected_at_broker: boolean; stop_order_ids: readonly string[] }) => protectionOf(p) === "bare" && p.stop_order_ids.length > 0;

/**
 * Positions not fully protected, in a sentence. "No protective stop" is said only of those with no stop on record:
 * execution also reports not protected when a stop rests for less than the quantity held, or is being cancelled. It
 * keeps the id of a stop that has gone too, so a stop on record is never said to cover even a part.
 */
export function bareWords(n: number, partly: number, late = false): string {
  const when = late ? " when last heard" : "";
  const verb = late ? (n === 1 ? "was" : "were") : n === 1 ? "is" : "are";
  if (partly === 0) return `${positionsWords(n)} ${late ? "had" : n === 1 ? "has" : "have"} no protective stop at the broker${when}.`;
  const none = n - partly;
  return `${positionsWords(n)} ${verb} not fully protected at the broker${when}${none > 0 ? `, ${none} of them with no stop on record` : ""}. ${partly === 1 ? "A stop on record may be missing or cover only part of it" : "The stops on record may be missing or cover only part of them"}.`;
}

const positionsWords = (n: number) => (n === 1 ? "1 position" : `${n} positions`);

/**
 * The tile of a row that holds a position without a confirmed stop at the broker; null when every position has one.
 * Bare is a known fault and is red; flagged protected with no stop id is not known, never read as protected (rule 7).
 */
function protectTile(id: string, name: string, snap: SnapshotRow): SafetyTile | null {
  const read = snap.state.positions.map(protectionOf);
  const bare = read.filter((x) => x === "bare").length;
  const unconfirmed = read.filter((x) => x === "unconfirmed").length;
  if (bare === 0 && unconfirmed === 0) return null;
  const notConfirmed = unconfirmed > 0 ? `${positionsWords(unconfirmed)} flagged protected with no stop order id: not confirmed.` : null;
  const base = { key: `protect-${id}`, kind: "protect" as const, label: `${name} positions`, source: "snapshot" as const, stale: false, conflict: false };
  if (bare === 0) return { ...base, on: null, word: "Stop not confirmed", tone: "warn", detail: notConfirmed };
  const partly = snap.state.positions.filter(isPartly).length;
  const said = bareWords(bare, partly);
  return { ...base, on: false, unprotected: bare, partly, word: partly === bare ? "Not fully protected" : "Not protected", tone: "bad", detail: notConfirmed ? sentence(said, notConfirmed) : said };
}

/** Execution's findings of a position it cannot account for, once confirmed (seen by two polls in a row). */
const CONFIRMED_STRAY: ReadonlySet<string> = new Set(["UNKNOWN_POSITION", "SHORT_POSITION"]);

/**
 * The tile of an account whose broker holds more positions than its engines list; null when every one is listed.
 * Shares delivered by an exercise or assignment belong to no engine: execution counts them at the broker and rests
 * their stop itself, in the session only, so nothing in a snapshot row says whether that stop is there. That is not
 * known, and never under an all-clear (rule 7). A count execution did not send is not known either.
 *
 * Positions are matched by instrument, as the broker counts them: two engines in one contract are one position there.
 * The rows are separate reads and may come from two snapshots around a fill, so the smallest excess is the one said.
 *
 * An engine's own exit can look the same for up to a minute: execution counts from its last read of the broker, so a
 * snapshot sent right after a sell still counts the position the engine has closed. The words allow for that, unless
 * execution has confirmed one it cannot account for (a finding with no `_UNCONFIRMED`): then it is checked at once.
 *
 * `complete` is false while some engine's rows were not all read: a position it holds would then be in the excess, so
 * the excess is said as a count that cannot be compared, never as a position no engine lists.
 */
function unlistedTile(account: string, rows: readonly SnapshotRow[], complete: boolean, restsOn: string[]): SafetyTile | null {
  const base = { restsOn, key: `protect-broker${ACCOUNT_SEP}${account}`, kind: "protect" as const, label: `Broker positions, ${account}`, on: null, tone: "warn" as const, source: "snapshot" as const, stale: false, conflict: false };
  const counts = rows.map((r) => r.account.brokerPositionCount).filter((n): n is number => n !== null);
  if (counts.length === 0) return { ...base, word: "Not known", detail: "Execution's snapshot does not say how many positions the broker holds, so one that no engine lists would not show here." };
  const listed = new Set(rows.flatMap((r) => r.state.positions.map((p) => p.occ ?? p.symbol))).size;
  const n = Math.min(...counts) - listed;
  if (n <= 0) return null;
  const them = n === 1 ? "it" : "them";
  const confirmed = rows.some((r) => r.state.health.codes.some((c) => CONFIRMED_STRAY.has(c)));
  if (!complete) return { ...base, word: "Not known", detail: `The broker holds ${positionsWords(n)} more than the snapshots read here list. Not every engine's snapshot is here to compare, so whether an engine holds ${them} is not known.${confirmed ? " Execution has confirmed a position it cannot account for: check at the broker now." : ""}` };
  if (confirmed)
    return { ...base, unlisted: n, strayConfirmed: true, word: "Stop not known", detail: `The broker holds ${positionsWords(n)} that no engine lists, and execution has confirmed a position it cannot account for. Whether a stop protects ${them} is not known here: check at the broker now.` };
  return { ...base, unlisted: n, word: "Stop not known", detail: `The broker holds ${positionsWords(n)} that no engine lists: delivered shares, or ${n === 1 ? "one" : "some"} an engine had just closed when this was sent. Whether a stop protects ${them} is not known here: if the next snapshot says the same, check at the broker.` };
}

/** The engines an arm record gives a budget above zero. */
const fundedBy = (record: ArmRecord | null): Set<string> => new Set((record?.budgets ?? []).filter((b) => b.usd > 0).map((b) => b.engine));

/**
 * A row that says "not armed" only because the arming gives its engine no budget. Execution's row is "armed and this
 * engine has a budget", so such an engine reads not armed for as long as the arming lasts: that is what the record
 * asks for, not a disagreement. It is taken as that only when the row itself agrees on every point: no budget in the
 * record, a budget of zero in the row, and no disarm code (a desk that disarmed itself is never waved through).
 */
const unfundedOff = (s: SnapshotRow, funded: ReadonlySet<string>): boolean =>
  !s.state.armed && !funded.has(s.engine) && s.state.budget_usd === 0 && (s.state.disarmed_codes ?? []).length === 0;

/**
 * Why the api's record says armed while a snapshot row says not armed, as far as the snapshot itself tells. The api's
 * armed state is its audit row. A row is not armed when execution disarmed itself since (its codes are in the row),
 * and when execution has not taken the arming up yet or refused it (gateway `ARM_REFUSED`: those codes are in its log,
 * not in the snapshot). Nothing is guessed: a cause is named only when the row shows it.
 */
function notTakenUp(off: readonly SnapshotRow[]): string {
  const lead = "The api recorded the arming, but execution reports";
  const codes = [...new Set(off.flatMap((s) => s.state.disarmed_codes ?? []))].sort();
  if (codes.length > 0) return `${lead} it disarmed since: ${codes.join(", ")}. No entry is sent until a new arming is in force.`;
  return `${lead} it is not armed and gives no disarm code. Execution takes an arming up within seconds; if this stays, it refused the arming and no entry is sent. Its log says why (ARM_REFUSED).`;
}

/**
 * Execution's own health for an engine's row (`health.status`, `health.codes`): a reconcile mismatch (UNKNOWN_POSITION,
 * UNKNOWN_ORDER, ...) or a journal fault is reported there and nowhere else. Execution disarms on it, so the arm tile
 * reads "Not armed" and nothing is latched: without this the verdict could say "All clear" over a stray position at the
 * broker (rule 7). A latch stays "Latched" with the health codes added; anything else turns "Execution degraded".
 */
function healthTile(t: SafetyTile, snap: SnapshotRow): SafetyTile {
  const h = snap.state.health;
  if (h.status === "ok" && h.codes.length === 0) return t;
  // A position finding seen on one poll only is reported `<CODE>_UNCONFIRMED` (a position read lagging a fill does
  // this once); execution reports it as a finding only if the next poll sees it too. Still not clear: it says checking.
  const checking = h.status !== "down" && h.codes.length > 0 && h.codes.every((c) => c.endsWith("_UNCONFIRMED"));
  const why = checking
    ? `Execution saw a position disagree once (${h.codes.join(", ")}) and checks it again on its next poll.`
    : `Execution reports its health ${h.status}${h.codes.length > 0 ? `: ${h.codes.join(", ")}` : ""}.`;
  if (t.on === true) return { ...t, degraded: true, detail: sentence(t.detail, why) };
  return {
    ...t,
    held: false,
    degraded: true,
    word: h.status === "down" ? "Execution down" : checking ? "Execution checking" : "Execution degraded",
    tone: "warn",
    detail: t.held && t.detail ? sentence(why, t.detail) : why,
  };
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
  // Every account's row of an engine's snapshot, never only the first: a second account's kill or latch is a switch too.
  const rowsOf = (e: string): SnapshotRow[] => {
    const r = snapshots[e];
    return r && r.ok ? r.data.rows : [];
  };
  const skippedOf = (e: string): number => {
    const r = snapshots[e];
    return r && r.ok ? (r.data.skipped ?? 0) : 0;
  };
  // An engine with one account keeps the bare key ("kill-gap_hunter"); with more, each account's tiles and source carry
  // it ("kill-gap_hunter@live-second"), so every reader that finds a tile by key still finds them all (`tilesOf`).
  const perRow = (e: string) => {
    const rows = rowsOf(e);
    return rows.map((row) => ({ row, id: rows.length > 1 ? `${e}${ACCOUNT_SEP}${row.account_ref}` : e, name: rows.length > 1 ? `${label(e)}, ${row.account_ref}` : label(e) }));
  };

  // Accounts that are armed, or in dispute about it (counted as armed): a hold there costs trades.
  const armedAccounts = new Set<string>();
  // Arming, per account.
  if (c) {
    for (const a of c.arms) {
      const expires = a.record ? Date.parse(a.record.expires_at) : NaN;
      const live = a.armed && Number.isFinite(expires) && expires > now.getTime();
      const snaps = engines.flatMap(rowsOf).filter((s) => s.account_ref === a.account_ref);
      // An engine this arming gives no budget reads "not armed" in execution's row and is not a dispute, but only
      // beside an engine the arming does fund whose row says armed: with no such row nothing shows that execution
      // took the arming up, and every "not armed" stays in question.
      const funded = fundedBy(a.record);
      const tookUp = live && snaps.some((s) => s.state.armed && funded.has(s.engine));
      const unfunded = tookUp ? snaps.filter((s) => unfundedOff(s, funded)) : [];
      const conflict = snaps.some((s) => s.state.armed !== live && !unfunded.includes(s));
      const noBudget = [...new Set(unfunded.map((s) => label(s.engine)))];
      if (live || conflict) armedAccounts.add(a.account_ref);
      tiles.push({
        key: `arm-${a.account_ref}`,
        kind: "arm",
        label: `Arming, ${a.account_ref}`,
        on: conflict ? null : live,
        word: conflict ? "In dispute" : live ? "Armed" : "Not armed",
        tone: conflict ? "warn" : live ? "info" : "neutral",
        detail: conflict
          ? live
            ? notTakenUp(snaps.filter((s) => !s.state.armed && !unfunded.includes(s)))
            : "The control state shows no arming in force, but execution's snapshot says it is armed."
          : live && a.record
            ? `Until ${nyStamp(a.record.expires_at)}${noBudget.length > 0 ? `. No budget for ${noBudget.join(" or ")} in this arming: it reads not armed and sends no entry.` : ""}`
            : a.armed
              ? "The arming window has ended."
              : a.disarm
                ? `Disarmed ${nyStamp(a.disarm.ts)}, ${DISARM_WHY[a.disarm.reason_code] ?? a.disarm.reason_code}. Trading is off: no arming is in force.`
                : "Trading is off: no arming is in force.",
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
  tiles.push(killTile("kill-root", "Root kill (every engine)", killReading(c ? c.kill.root : null, null, null, false), null, false));

  // An unreadable calendar is taken as open: a hold is not called harmless on a guess.
  const marketOpen = input.market !== "closed";
  const rootOn = c !== null && c.kill.root.state !== null && inForce(c.kill.root);
  for (const e of engines) {
    const kf = c ? (c.kill.engines[e] ?? null) : null;
    const rows = perRow(e);
    // No row to read: the kill is the control state's alone, as before any snapshot.
    const each = rows.length > 0 ? rows : [{ row: null, id: e, name: label(e) }];
    for (const { row: snap, id, name } of each) {
      const sf = snap ? freshnessOf({ ageS: snap.age_s, stale: snap.stale }) : null;
      const r = killReading(kf, snap ? snap.state.kill_state : null, snap ? snap.state.slo.heartbeat_age_s : null, sf ? isStale(sf) : false);
      const urgent = marketOpen && snap !== null && armedAccounts.has(snap.account_ref);
      const t = killTile(`kill-${id}`, `${name} kill`, r, sf, urgent);
      if (rootOn && t.on === false && !t.held) t.detail = "Its own file is off, but the root kill stops it too.";
      tiles.push(t);
    }
  }

  const protect: SafetyTile[] = [];
  // Latches and unprotected positions, from every account's row of each engine's snapshot.
  for (const e of engines) {
    const r = snapshots[e];
    const rows = perRow(e);
    const skipped = skippedOf(e);
    if (rows.length === 0) {
      // Never "clear" without a snapshot: the latch is not known. Said as "none sent yet" or "unreadable", with why.
      // An answer whose every row could not be read is unreadable, not "none sent yet".
      const missing = skipped === 0 && (!r || (r.ok ? true : r.missing === true));
      sources.push({ key: `snap-${e}`, label: `${label(e)} snapshot`, state: missing ? "no_data" : "unreadable", fresh: null, stale: false, lateAfterS: SNAPSHOT_LATE_AFTER_S });
      tiles.push({
        key: `latch-${e}`,
        kind: "latch",
        label: `${label(e)} latch`,
        on: null,
        word: missing ? "No snapshot yet" : "Unknown",
        tone: missing ? "neutral" : "warn",
        detail: missing
          ? "Execution has sent no snapshot for this engine, so its latches are not known."
          : skipped > 0
            ? `${rowsWords(skipped)} of the snapshot could not be read, so its latches are not known.`
            : "The snapshot could not be read, so its latches are not known.",
        source: "snapshot",
        stale: false,
        conflict: false,
      });
      continue;
    }
    for (const { row: snap, id, name } of rows) {
      const f = freshnessOf({ ageS: snap.age_s, stale: snap.stale });
      const stale = isStale(f);
      sources.push({ key: `snap-${id}`, label: `${name} snapshot`, state: "read", fresh: f, stale, lateAfterS: SNAPSHOT_LATE_AFTER_S });
      const latched = snap.state.latches.length > 0;
      const paused = pausesOf(snap);
      const base: SafetyTile = { key: `latch-${id}`, kind: "latch", label: `${name} latch`, on: latched, word: latched ? "Latched" : "Clear", tone: latched ? "bad" : "good", detail: latched ? `Codes: ${snap.state.latches.join(", ")}` : null, source: "snapshot", stale: false, conflict: false };
      // A pause is never a clear: the engine's new entries are off, as with execution's own kill hold.
      const t: SafetyTile =
        paused.length === 0
          ? base
          : latched
            ? { ...base, detail: sentence(base.detail, pauseWhy(paused)) }
            : { ...base, held: true, word: "Entries held", tone: marketOpen && armedAccounts.has(snap.account_ref) ? "warn" : "neutral", detail: pauseWhy(paused) };
      const h = healthTile(t, snap);
      tiles.push(stale ? lateTile(h, "snapshot", f.state === "unknown") : h);
      const p = protectTile(id, name, snap);
      // First in the card: nothing else on it needs the owner sooner.
      if (p) protect.push(stale ? lateTile(p, "snapshot", f.state === "unknown") : p);
    }
    if (skipped > 0) {
      // A row that could not be read may be an account with a kill or a latch on: not known, never left out.
      sources.push({ key: `snap-${e}${ACCOUNT_SEP}unread`, label: `${label(e)} snapshot, unreadable rows`, state: "unreadable", fresh: null, stale: false, lateAfterS: SNAPSHOT_LATE_AFTER_S });
      tiles.push({
        key: `latch-${e}${ACCOUNT_SEP}unread`,
        kind: "latch",
        label: `${label(e)}, unreadable accounts`,
        on: null,
        word: "Not known",
        tone: "warn",
        detail: `${rowsWords(skipped)} of this engine's snapshot could not be read: the kill, latches and positions on ${skipped === 1 ? "that account are" : "those accounts are"} not known.`,
        source: "snapshot",
        stale: false,
        conflict: false,
      });
    }
  }

  const allRows = engines.flatMap(perRow);
  const complete = engines.every((e) => rowsOf(e).length > 0 && skippedOf(e) === 0);
  for (const account of [...new Set(allRows.map((x) => x.row.account_ref))].sort()) {
    const mine = allRows.filter((x) => x.row.account_ref === account);
    const t = unlistedTile(account, mine.map((x) => x.row), complete, mine.map((x) => `snap-${x.id}`));
    if (!t) continue;
    const late = mine.map((x) => freshnessOf({ ageS: x.row.age_s, stale: x.row.stale })).filter(isStale);
    protect.push(late.length > 0 ? lateTile(t, "snapshot", late.every((f) => f.state === "unknown")) : t);
  }
  tiles.unshift(...protect);

  // What control says is only as current as the control document itself.
  const dated = cf === null || cf.state === "fresh" ? tiles : tiles.map((t) => (t.source !== "control" && !(t.held && t.kind === "kill") ? t : cf.state === "unknown" ? undatedTile(t) : lateTile(t, "control state")));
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
    const late = sourceKeysOf(x).some((k) => newlyLate.has(k)) || (held !== null && lateNow.has(sourceKeyOf(x)));
    return late ? lateTile(x, x.source === "control" ? "control state" : "snapshot") : x;
  });
  return { tiles, sources, ...overallOf(tiles, sources) };
}

/** Between an engine and an account in a tile's key, when an engine's snapshot has more than one account's row. */
export const ACCOUNT_SEP = "@";

const rowsWords = (n: number) => (n === 1 ? "1 account row" : `${n} account rows`);

/**
 * Every tile of one kind for one engine: one per account when its snapshot has more than one, and the tile that says
 * some of its rows could not be read. A reader that takes only the first would leave a second account's switch out.
 */
export function tilesOf(view: SafetyView, kind: "kill" | "latch", engine: string): SafetyTile[] {
  const bare = `${kind}-${engine}`;
  return view.tiles.filter((t) => t.key === bare || t.key.startsWith(`${bare}${ACCOUNT_SEP}`));
}

/** "gap_hunter" → "Gap Hunter". */
export function label(engine: string): string {
  return engine.split("_").map((p) => (p ? p[0]!.toUpperCase() + p.slice(1) : p)).join(" ");
}
