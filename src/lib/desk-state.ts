import { describeAge, duration } from "./freshness";
import { CONTROL_LATE_AFTER_S, controlFreshness, type Read, type Tone } from "./safety";
import type { ControlState, KillFile } from "./types";

// The line at the top of every page: whether trading is armed and whether a kill is on, from the same control-state
// read the owner controls and the safety card use, with the age of that read. It is said on the pages that draw no
// switch of their own too. It speaks for the control state alone: it reads no snapshot, so it never says more than
// "the control state shows no kill", and the safety card stays the place where a snapshot that disagrees is shown. It never says "not armed" or "no kill" on a read that failed, is still on its way, or is
// late: then it says the state is not known. A kill that was read stays shown however old the read is.

export interface DeskKill {
  /** "root", or an engine. */
  where: string;
  /** 1, 2 or 3; null when the kill file could not be read, which counts as in force. */
  level: number | null;
}

/** What one read of the control state says, as far as the top line needs it. */
export interface DeskStateRead {
  kills: DeskKill[];
  /** The accounts armed now: armed, with an arming window that has not ended. */
  armed: string[];
  /**
   * Seconds from the read to the end of each armed account's window, by the console's clock. The browser counts down
   * from there and never compares its own clock with the window's end.
   */
  endsInS: Record<string, number>;
  /** How old the control document was at the draw, in seconds; null when its own time cannot be read. */
  ageS: number | null;
}

const inForce = (f: KillFile): boolean => f.unreadable || (f.state !== null && f.state > 0);

/**
 * The top line's input from one read of the control state; null when the read failed. `drawnAtMs` is the console's
 * clock at the draw the read belongs to: the arming windows are counted from there, because the browser counts on from
 * that same draw. A read that answers late does not shorten them.
 */
export function deskStateOf(control: Read<ControlState>, now: Date, drawnAtMs: number = now.getTime()): DeskStateRead | null {
  if (!control.ok) return null;
  const c = control.data;
  const kills: DeskKill[] = [];
  if (inForce(c.kill.root)) kills.push({ where: "root", level: c.kill.root.unreadable ? null : c.kill.root.state });
  for (const e of Object.keys(c.kill.engines).sort()) {
    const f = c.kill.engines[e]!;
    // An engine stopped only by the root kill is said once, by the root kill.
    if (inForce(f) && f.source !== "root") kills.push({ where: e, level: f.unreadable ? null : f.state });
  }
  const armed: string[] = [];
  const endsInS: Record<string, number> = {};
  for (const a of c.arms) {
    const ends = a.record ? Date.parse(a.record.expires_at) : NaN;
    if (!a.armed || !Number.isFinite(ends) || ends <= now.getTime()) continue;
    armed.push(a.account_ref);
    endsInS[a.account_ref] = Math.floor((ends - drawnAtMs) / 1000);
  }
  const f = controlFreshness(c.as_of, now);
  return { kills, armed, endsInS, ageS: f.state === "unknown" ? null : f.ageS };
}

export interface DeskBannerView {
  state: "kill" | "armed" | "idle" | "unknown";
  tone: Tone;
  /** The headline: never colour alone. */
  word: string;
  line: string;
  /** How old the read behind it is, in words; null when nothing was read. */
  age: string | null;
  /** When the arming window ends, counted down: "arming ends in 3 h 59 min"; null when not armed or not known now. */
  armEnds: string | null;
}

const NO_KILL = "The control state shows no kill. Latches and what each engine reports are on the safety card.";
const where = (w: string): string => (w === "root" ? "every engine" : w.replaceAll("_", " "));
const killWords = (k: DeskKill): string => (k.level === null ? `Kill file unreadable (counts as kill 1) on ${where(k.where)}` : `Kill ${k.level} on ${where(k.where)}`);

/** What the top line holds between draws: the read it shows, the stamp of the draw it came with, and whether a newer read failed. */
export interface DeskHeld {
  read: DeskStateRead | null;
  stamp: number;
  /** A read after this one failed: this one is shown on, because it holds a kill. */
  failedSince: boolean;
}

/**
 * What the line holds after the read of the draw stamped `stamp` came in. An answer from a draw older than the one
 * held is left out. A failed read is "not known", with one exception: a kill that was read is not taken off the
 * screen by a read that failed. It stays, marked as from the read before, until a read that succeeds says otherwise.
 */
export function heldAfter(held: DeskHeld | null, read: DeskStateRead | null, stamp: number): DeskHeld {
  if (held !== null && stamp < held.stamp) return held;
  if (read === null && held !== null && held.read !== null && held.read.kills.length > 0) return { ...held, failedSince: true };
  return { read, stamp, failedSince: false };
}

/**
 * The top line for a read and the time since the browser first saw its draw. `read` is "reading" before any answer
 * and null for a read that failed. `failedSince`: a newer read failed (`heldAfter`).
 */
export function deskBanner(r: DeskStateRead | null | "reading", sinceDrawS: number, failedSince = false): DeskBannerView {
  if (r === "reading") {
    return { state: "unknown", tone: "warn", word: "Being read", line: "Whether trading is armed, and whether a kill is on, is not known yet. This is not an all-clear.", age: null, armEnds: null };
  }
  if (r === null) {
    return {
      state: "unknown",
      tone: "warn",
      word: "Not known",
      line: "The control state could not be read: whether trading is armed, and whether a kill is on, is not known. This is not an all-clear. Every kill can still be sent.",
      age: null,
      armEnds: null,
    };
  }
  // An arming whose window has ended since the read is no longer armed: the console would not arm it either.
  const left = (a: string): number => (r.endsInS[a] ?? 0) - sinceDrawS;
  const read: DeskStateRead = { ...r, armed: r.armed.filter((a) => left(a) > 0) };
  const soonest = read.armed.length === 0 ? null : read.armed.reduce((x, y) => (left(y) < left(x) ? y : x));
  const armEnds = soonest === null ? null : `arming${read.armed.length > 1 ? ` of ${soonest}` : ""} ends in ${duration(left(soonest))}`;
  const total = read.ageS === null ? null : read.ageS + sinceDrawS;
  const late = total === null || total > CONTROL_LATE_AFTER_S;
  const age = total === null ? "read, age not known" : `read ${describeAge(total)}`;
  const arming = read.armed.length > 0 ? `armed on ${read.armed.join(", ")}` : "not armed";
  if (read.kills.length > 0) {
    return {
      state: "kill",
      tone: "bad",
      word: read.kills.map(killWords).join("; "),
      line: failedSince
        ? `The newest read of the control state failed, so this is from the read before it, when trading was ${arming}. The kill is shown until a new read says otherwise.`
        : late
          ? `Trading was ${arming} when this was read. The read is late, so that may have changed; the kill is shown until a new read says otherwise.`
          : `Trading is ${arming}.`,
      age,
      armEnds: late || failedSince ? null : armEnds,
    };
  }
  if (late) {
    return {
      state: "unknown",
      tone: "warn",
      word: "Not known now",
      line: `When last read, the control state showed trading ${arming} and no kill. That read is late, so this is not known now. This is not an all-clear.`,
      age,
      armEnds: null,
    };
  }
  // Said of the control state only: an engine's snapshot may say otherwise, and the safety card is where that shows.
  if (read.armed.length > 0) return { state: "armed", tone: "info", word: `Armed: ${read.armed.join(", ")}`, line: NO_KILL, age, armEnds };
  return { state: "idle", tone: "neutral", word: "Not armed", line: NO_KILL, age, armEnds: null };
}
