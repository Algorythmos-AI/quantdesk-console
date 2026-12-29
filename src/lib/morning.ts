import { nyDate, nyStamp } from "./ny";
import { label, type Tone } from "./safety";
import { bothTimes, CAUSE_FIRST_WORDS, LIMITS_DIFFER_WORDS, type Arming, type ArmingSaid } from "./standing-switch";
import type { Calendar } from "./types";

// The morning page: one verdict on the night that has just ended, for a reader who was away from the desk.
//
// Everything here is worked out from a closed input: no read is made and no clock is looked at. Each fact in the input
// is yes, no, not known, or not visible here (the api does not serve it yet), and the rules are complete over all four:
// when the api starts to serve the night's own record, only what fills the input changes (lib/morning-input.ts).
//
// The rules are tried in a fixed order and the first that applies decides (`morningView`): a fault that was read;
// then something the verdict rests on that was not read; then the owner's own stop; then a day with no session; then
// a clean night on which something did not run; and last, with nothing left to doubt, a night that worked (rule 7):
// as planned only when no stop of the owner's, though it is over by now, was in it.

/** One fact as it was read. "not_visible": the api does not serve it yet, so no read could have found it. */
export type Fact = "yes" | "no" | "not_known" | "not_visible";

/** A fact recorded for one session. `day` is that session's New York day: an answer for another day says nothing here. */
export interface Recorded {
  fact: Fact;
  day: string | null;
}

export type CalendarDay = Calendar["days"][number];

/**
 * The night the page reports: the latest New York day that has ended. A session day ends at its close; a day with no
 * session has nothing to wait for. `runningNow`: a later session is open at this moment.
 */
export type Night =
  | { kind: "session"; day: string; runningNow: boolean }
  | { kind: "closed"; day: string; lastSession: string | null; runningNow: boolean }
  | { kind: "not_known" };

/** The session the facts are about: the night's own, or on a closed day the last one before it; null when there is none. */
export const sessionOf = (night: Night): string | null => (night.kind === "session" ? night.day : night.kind === "closed" ? night.lastSession : null);

const DAY_MS = 86_400_000;
const shift = (date: string, days: number): string => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

type DayRead = { kind: "session"; open: number; close: number; row: CalendarDay } | { kind: "closed" } | { kind: "unreadable" } | { kind: "missing" };

/** One day of the calendar as it can be read: a row with one time and not the other, or times out of order, cannot. */
function readDay(days: readonly CalendarDay[], date: string): DayRead {
  const row = days.find((d) => d.date === date);
  if (!row) return { kind: "missing" };
  if (row.open === null && row.close === null) return { kind: "closed" };
  if (row.open === null || row.close === null) return { kind: "unreadable" };
  const open = Date.parse(row.open);
  const close = Date.parse(row.close);
  if (!Number.isFinite(open) || !Number.isFinite(close) || close <= open) return { kind: "unreadable" };
  return { kind: "session", open, close, row };
}

/** The last session before `date`, through closed days only; null when the calendar read does not reach one. */
function lastSessionBefore(days: readonly CalendarDay[], date: string): string | null {
  for (let d = shift(date, -1); ; d = shift(d, -1)) {
    const r = readDay(days, d);
    if (r.kind === "session") return d;
    if (r.kind !== "closed") return null;
  }
}

/**
 * Which night to report at `nowMs`, from the calendar's own rows. After today's close it is today's session; on a day
 * with no session it is that day; before the open, and while a session runs, it is the day before. A day the calendar
 * does not hold, or holds unreadably, is not known: never a weekday guess.
 */
export function reportedNight(days: readonly CalendarDay[], nowMs: number): Night {
  const today = nyDate(nowMs);
  const t = readDay(days, today);
  if (t.kind === "missing" || t.kind === "unreadable") return { kind: "not_known" };
  if (t.kind === "closed") return { kind: "closed", day: today, lastSession: lastSessionBefore(days, today), runningNow: false };
  if (nowMs >= t.close) return { kind: "session", day: today, runningNow: false };
  const runningNow = nowMs >= t.open;
  const before = shift(today, -1);
  const p = readDay(days, before);
  if (p.kind === "session") return { kind: "session", day: before, runningNow };
  if (p.kind === "closed") return { kind: "closed", day: before, lastSession: lastSessionBefore(days, before), runningNow };
  return { kind: "not_known" };
}

export interface SessionTimes {
  day: string;
  open: string;
  close: string;
  halfDay: boolean;
}

/** What comes next: a session running now, one that opens within a day ("tonight"), none tonight, or not known. */
export type Tonight = { kind: "running"; day: string; close: string } | ({ kind: "tonight" } & SessionTimes) | { kind: "none"; next: SessionTimes | null } | { kind: "not_known" };

export function tonightOf(days: readonly CalendarDay[], nowMs: number): Tonight {
  let read = 0;
  for (let d = nyDate(nowMs); ; d = shift(d, 1)) {
    const r = readDay(days, d);
    if (r.kind === "missing" || r.kind === "unreadable") break;
    read += 1;
    if (r.kind !== "session" || nowMs >= r.close) continue;
    if (nowMs >= r.open) return { kind: "running", day: d, close: r.row.close! };
    const s: SessionTimes = { day: d, open: r.row.open!, close: r.row.close!, halfDay: r.row.half_day };
    return r.open - nowMs <= DAY_MS ? { kind: "tonight", ...s } : { kind: "none", next: s };
  }
  // No session ahead in the days read. "None tonight" needs today and tomorrow both read; fewer is not known.
  return read >= 2 ? { kind: "none", next: null } : { kind: "not_known" };
}

/**
 * Something that stopped trading. A disarm or a kill is the owner's or the desk's own ("system"). `openingRow`: the
 * disarm written when a journal is first made. `standing`: it is still in force.
 * That opening row: Nobody decided it, so it never counts as the owner stopping the desk.
 */
export type Stop =
  | { what: "disarm"; by: "owner"; openingRow: boolean; standing: boolean; since?: string }
  /** `since`: its day, when it is older than the session reported; "not_known" when no read says its day. `ended`: an arming has ended it, in the session or after it. */
  | { what: "disarm"; by: "system"; code: string | null; since: string | null; ended?: true }
  /** `engine`: the one engine the switch stops, or null for the switch that stops the whole desk. */
  | { what: "kill"; by: "owner" | "system"; engine: string | null; standing: boolean; since?: string };

/** A stop of a day before that was ended inside the session: no read says which of the two nights it belongs to. */
export interface UnplacedStop {
  what: "disarm" | "kill";
  /** Null: by a name this page does not know. */
  by: "owner" | "system" | null;
  engine: string | null;
  day: string;
}

/**
 * A stop that is told beside the verdict, once, by the night of its own New York day: one made before the open and over
 * when the session armed, which is no stop of the session; or a kill whose end left no row, which may have been one.
 */
export interface ToldStop {
  what: "disarm" | "kill";
  /** Null: by a name this page does not know. */
  by: "owner" | "system" | null;
  engine: string | null;
  at: string;
  /** What ended it: a yes that the session armed under, a yes and nothing armed, an arming by hand, the kill lifted, or somebody on the server. */
  ended: "armed" | "yes" | "by_hand" | "lifted" | "server";
}
const ENDED_WORDS: Record<ToldStop["ended"], string> = {
  armed: "A new yes was given after it, before the session armed.",
  yes: "A new yes was given after it, before the open.",
  by_hand: "It was armed by hand after it, before the open.",
  lifted: "It was lifted before the open.",
  server: "It was ended on the server, and when is not known.",
};

/**
 * Something of a day after the night reported that is so at the read: a stop still in force, or a loss limit of that
 * day. It is told as of now and changes nothing of the night.
 */
export type NowItem = ({ what: "disarm" | "kill"; by: "owner" | "system" | null; engine: string | null; code: string | null } | { what: "latch"; code: string }) & { at: string };

/** What a stop of the audit list was, and whose. */
function stopWords(s: Pick<UnplacedStop, "what" | "by" | "engine">): string {
  if (s.what === "disarm") return s.by === "owner" ? "You switched trading off" : s.by === "system" ? "The desk switched trading off by itself" : "Trading was switched off";
  const kill = s.engine === null ? "a kill switch" : `the kill switch of ${label(s.engine)}`;
  return s.by === "owner" ? `You set ${kill}` : `${kill.charAt(0).toUpperCase()}${kill.slice(1)} was set`;
}

/** The end-of-day check of the books against the broker, as recorded for one session. */
export type Books = { state: "not_visible" } | { state: "not_known" } | { state: "read"; day: string; result: string; mismatches: number | null; orphans: number | null };

export interface MorningInput {
  night: Night;
  /**
   * Whether trading was armed for the session, read from the control state's arming record (or the audit list's arm
   * row) and from nothing else. An engine's own armed flag only tells that the engine is running: it has no place
   * here.
   */
  armRecordInControl: Recorded;
  /** Whether execution took that arming up. The record is written before execution reads it, so it is only a request. */
  armTakenUp: Recorded;
  /** Why it did not arm, in plain words; null while that is not served. */
  whyNotArmed: string | null;
  /** The stops and kills that count for this night, and whether they could be read whole. */
  stops: { read: Fact; events: Stop[]; unplaced?: UnplacedStop[]; told?: ToldStop[] };
  /** Every latch code a snapshot row lists, but for a loss limit of a later day. Any one is red. */
  latches: string[];
  /** Those of them that only a late row lists: on when last heard. */
  latchesLate?: string[];
  /** What is so now and belongs to a day after the night. */
  now?: NowItem[];
  /**
   * Whether the reads can still say that no engine reached its own loss limit. That limit lasts one New York day, stops
   * one engine only and writes no row, so once the day is over a snapshot no longer tells of it.
   */
  engineLimitSeen: boolean;
  /** The session's closed trades: a count, never a result. */
  trades: { read: Fact; count: number | null };
  /**
   * What is open at the broker now, from execution's snapshots: a count is null when it could not be read. `fresh`:
   * every snapshot behind the counts is within its limit. `brokerViewOk`: execution's own checks of its view of the
   * broker, and of its records against it, are both ok. Without both, "nothing open" is what was last seen, not what is so.
   */
  account: { positionsOpen: number | null; withoutStop: number | null; workingOrders: number | null; fresh: Fact; brokerViewOk: Fact; openSeenBeforeClose: boolean };
  /** What the broker holds that the desk cannot account for, as execution's check against the broker names it. */
  unaccounted: ("order" | "position")[];
  books: Books;
  /** Whether the bot ran from its start to a clean finish. */
  botFinished: Recorded;
  /** "yes": an alert to the owner is known to be lost. "no" is weaker than it looks: a lost alert cannot always be seen. */
  pageKnownLost: Fact;
  oneContractTest: "passed" | "not_yet" | "failed" | "not_known" | "not_visible";
  /** The last backup's day, printed for the reader when there is one. No rule looks at it. */
  backupDay: string | null;
  /** Automatic arming now. A yes in force makes the owner's earlier disarm a thing of the past; and it may itself ask something of him. */
  auto: Arming;
  /** What that answer said, though it is late, and whether it says that a yes stands: null when it does not say. */
  autoSaid: { arming: ArmingSaid; granted: boolean | null };
}

export type VerdictKind = "red" | "not_known" | "owner_off" | "closed" | "amber" | "own_stop" | "unseen" | "green";

/** A state as a word with its tone; `unknown` draws the question mark. Never colour alone (rule 7). */
export interface Chip {
  word: string;
  tone: Tone;
  unknown: boolean;
}
export interface MorningLine {
  label: string;
  chip: Chip;
  note: string;
}
export interface MorningRow extends MorningLine {
  key: "bot" | "armed" | "trades" | "closed" | "books";
}

export interface MorningView {
  verdict: { kind: VerdictKind; word: string; headline: string; sentence: string };
  /** What the owner can do, in order. */
  needsYou: string[];
  /** Said when that list is empty: over "not known" it never says that nothing needs the owner. */
  needsNote: string;
  /** On a closed day, the last session, which the rows then tell of. */
  rowsAbout: string | null;
  rows: MorningRow[];
  /** The one-contract test, on a night that had a session: said on its own, whatever the verdict. */
  oneContractTest: MorningLine | null;
  pages: MorningLine;
  backup: string | null;
}

const chip = (word: string, tone: Tone, unknown = false): Chip => ({ word, tone, unknown });
const YES = chip("Yes", "good");
const NOT_KNOWN = chip("Not known", "warn", true);
const NOT_VISIBLE = chip("Not visible here", "neutral", true);
const NO_SESSION = chip("No session", "neutral");
const NOT_SHOWN = "Not shown on this console yet.";
const NO_TIME = "a time this page could not read";

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const positions = (n: number) => plural(n, "position", "positions");
const orders = (n: number) => plural(n, "order", "orders");
const lowerFirst = (s: string) => (/^[A-Z][a-z ]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);
const list = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** A code's own words, or null: only a code that is listed, never a name every object answers to. */
const wordsFor = (words: Readonly<Record<string, string>>, code: string): string | null => (Object.hasOwn(words, code) ? words[code]! : null);

/**
 * The latches that have plain words here, by the name execution's snapshot lists: the latch's own, in capitals. A file
 * of a latch that cannot be read is listed under the same name, as in force. Any other name is still a latch that
 * tripped, shown as its code.
 */
const LATCH_WORDS: Readonly<Record<string, string>> = {
  DAY: "the loss limit for the day is on",
  WEEK: "the loss limit for the week is on",
  CORRELATED: "engines lost together",
  ENGINE: "an engine reached its own loss limit",
  UNPROTECTED: "a position was left without a stop",
  STOP_SLIPPAGE: "stops filled worse than they should",
  FOLDER: "the latch files could not be read",
  ENGINE_SILENT: "an engine went silent",
  EXIT_NOT_FLAT: "an exit did not get the position flat",
  SELL_REFUSED: "the broker refused a sell",
  HELD_PAST_CLOSE: "a position was held past the close",
  BLIND_EXITS: "exits were sent blind more than once",
};
/** An alert names the same latch with a prefix (LATCH_UNPROTECTED) or by its reason (DAY_LOSS): one name for each. */
const latchName = (code: string): string => code.replace(/^LATCH_/, "").replace(/^(DAY|WEEK|CORRELATED|ENGINE)_LOSS$/, "$1");

/** The loss limits that last one New York day: one listed by a row of a later day is that day's. The week's and the standing ones say no day. */
const DAY_LATCHES: readonly string[] = ["DAY", "CORRELATED", "ENGINE"];
export const lastsOneDay = (code: string): boolean => DAY_LATCHES.includes(latchName(code));

/** Why the desk disarmed itself, by control@1's reason code; a code with no words here is shown as itself. */
const DISARM_WORDS: Readonly<Record<string, string>> = {
  LATCH: "a safety latch tripped",
  JOURNAL_FAILURE: "its journal failed",
  RECONCILE_MISMATCH: "the broker and its own records disagree",
  CLOCK_SKEW: "its clock is off",
  ENTITLEMENT_LOST: "it lost its market data rights",
  CONTRACT_MISMATCH: "its parts do not speak the same contract",
};
function disarmWords(code: string | null): string {
  if (code === null) return "and this page does not show why";
  const words = wordsFor(DISARM_WORDS, code);
  return words ? `because ${words}` : `(code ${code})`;
}
/** `over`: its day has ended, and the latch with it. `late`: only an old row lists it. That it may still be on is said, not that it was. */
function latchHeadline(code: string, is: "on" | "late" | "over" = "on"): string {
  const words = wordsFor(LATCH_WORDS, latchName(code));
  const old = is === "late";
  if (words === null) return `${old ? "By an old report, a" : "A"} latch tripped (${code})`;
  if (is === "over") return `A safety latch was on: ${words.replace(/ is on$/, " was on")}`;
  return `${old ? "By an old report, a" : "A"} safety latch is on: ${words}`;
}

const SEE_LATCH = "Open Today to see the latch and what it holds off.";
const SEE_LOSSES = "Open Trades to see that session's losses: its loss limit ended with the day.";
const SEE_DISARM = "Open Today and find out why the desk switched trading off.";
const SEE_KILL = "Open Today and look at the kill switches.";
/** One thing that is so now, in a sentence, and what it asks of the owner: his own stop asks nothing. */
function nowWords(n: NowItem): { sentence: string; todo: string | null } {
  const on = `on ${bothTimes(n.at) ?? NO_TIME}`;
  const say = (words: string) => ` Now, and no part of this night: ${lowerFirst(words)}.`;
  if (n.what === "latch") return { sentence: say(`${latchHeadline(n.code)}, as read ${on}`), todo: SEE_LATCH };
  const why = n.by === "system" && n.code !== null ? ` ${disarmWords(n.code)}` : "";
  if (n.what === "disarm") return { sentence: say(`${stopWords(n)}${why} ${on}, and nothing has armed it since`), todo: n.by === "owner" ? null : SEE_DISARM };
  return { sentence: say(`${stopWords(n)} ${on}, and it is still on`), todo: n.by === "owner" ? null : SEE_KILL };
}

/** What a later day's rows say holds now and the owner did not do himself: it goes before any fault of the last session. */
function nowFault(n: NowItem): Finding | null {
  if (n.what === "latch") return { headline: latchHeadline(n.code), todo: SEE_LATCH };
  if (n.by === "owner") return null;
  if (n.what === "kill") return { headline: `${stopWords(n)}, and it is still on`, todo: SEE_KILL };
  return { headline: `${stopWords(n)}${n.code === null ? "" : ` ${disarmWords(n.code)}`}, and nothing has armed it since`, todo: SEE_DISARM };
}

/** A record's answer for the night reported: one made for another session, or for no session, is not known. */
function forNight(r: Recorded, night: Night): Fact {
  if (r.fact !== "yes" && r.fact !== "no") return r.fact;
  return r.day !== null && r.day === sessionOf(night) ? r.fact : "not_known";
}

/** What is said of automatic arming beside a stop of the owner's: lifting a stop does not switch it on, a new yes does. */
const AUTO_NOTE: Record<ArmingSaid, string> = {
  on: " Automatic arming is on, so the desk may arm itself.",
  off: ` Automatic arming is off. ${CAUSE_FIRST_WORDS} Then it takes a new yes on the Switch page.`,
  suspended: " Automatic arming is suspended: the Switch page says why.",
  limits_differ: ` ${LIMITS_DIFFER_WORDS}`,
  unreported: " Your yes stands, but the order service has not reported: the desk may still arm itself.",
  unanswered: " Your yes is in, but the order service has not answered it yet: the desk may still arm itself.",
  still_suspended: " Automatic arming still says suspended after your yes: the Switch page says when to look again.",
  not_known: " This page could not read whether automatic arming is on: do not count on it being off.",
};
/** The same from an answer that is late or of no known age: what it said, as of when it was read. */
const AUTO_WAS: Record<ArmingSaid, string> = {
  on: "automatic arming was on",
  off: "automatic arming was off",
  suspended: "automatic arming was suspended",
  limits_differ: "your yes was for other limits than the server held",
  unreported: "your yes stood, and the order service had not reported",
  unanswered: "your yes was in, and the order service had not answered it",
  still_suspended: "automatic arming still said suspended after your yes",
  not_known: "it was not known whether automatic arming was on",
};
const autoNoteOf = (i: MorningInput): string => (i.auto === "late" ? ` When last read, ${AUTO_WAS[i.autoSaid.arming]}. That answer is late, or of no known age: do not count on it being off.` : AUTO_NOTE[i.auto]);
/** What automatic arming itself asks of the owner, on any night. */
const AUTO_TODO: Partial<Record<Arming, string>> = {
  suspended: "Automatic arming is suspended. Open Switch to see why, and once the cause is fixed give a new yes there.",
  // A yes was given a moment ago: it may yet count, so he is asked to look again before he is asked for another.
  still_suspended: "Automatic arming still says suspended after your yes. Open Switch in a few minutes. If it still says so 4 minutes after the yes, its cause must be fixed first. Then give a new yes there.",
  limits_differ: `Your yes was given for other limits than the server holds now. ${CAUSE_FIRST_WORDS} Then give a new yes on the Switch page.`,
};
/** What follows from the same two in a late answer, once he has seen on the Switch page what is so now. */
const AUTO_TODO_LATE: Partial<Record<Arming, string>> = {
  suspended: "If it still is, its cause must be fixed first. Then give a new yes there.",
  still_suspended: "If it still is, its cause must be fixed first. Then give a new yes there.",
  limits_differ: `${CAUSE_FIRST_WORDS} Then, if the limits still differ, give a new yes there.`,
};
/** A late answer that said so still asks: nothing says that it was put right since. */
function autoTodo(i: MorningInput): string | null {
  const todo = AUTO_TODO[i.autoSaid.arming];
  return todo === undefined ? null : i.auto === "late" ? `When last read, ${AUTO_WAS[i.autoSaid.arming]}. Open Switch to see what is so now. ${AUTO_TODO_LATE[i.autoSaid.arming]}` : todo;
}
/** The api ends a yes at any disarm and any kill: one that is in force was given after every such stop. */
const YES_IN_FORCE: readonly Arming[] = ["on", "limits_differ", "suspended", "unreported", "unanswered", "still_suspended"];
/** The readings that are said beside a stop of his that still holds, though a yes was given since: none of them is "on". */
const NOT_ON: readonly Arming[] = ["suspended", "unanswered", "still_suspended"];

/** Whether it armed: no record is no; a record is a yes only once execution took it up, and otherwise says as much as that does. */
function armedFact(input: MorningInput): { fact: Fact; record: Fact } {
  const record = forNight(input.armRecordInControl, input.night);
  return { record, fact: record === "yes" ? forNight(input.armTakenUp, input.night) : record };
}

const count = (v: number | null): number | null => (v !== null && Number.isInteger(v) && v >= 0 ? v : null);

/** The end-of-day results that say a difference was found. Any other that is not "OK" is a check that was not made. */
const NOT_FLAT = "EOD_NOT_FLAT";
const DIFFERENCE: readonly string[] = ["RECONCILE_MISMATCH", NOT_FLAT];

/**
 * Whether the books match the broker. Only "OK" with no mismatch and no orphan is a match: the check can say OK over
 * an order nobody accounts for, so a count that is missing is not known, never taken as none. A check that could not
 * be made (the broker did not answer, the run failed) found nothing, so it is not known and never a difference.
 */
function booksFact(b: Books, night: Night): Fact {
  if (b.state !== "read") return b.state;
  if (b.day !== sessionOf(night)) return "not_known";
  const mismatches = count(b.mismatches);
  const orphans = count(b.orphans);
  if ((mismatches ?? 0) > 0 || (orphans ?? 0) > 0 || DIFFERENCE.includes(b.result)) return "no";
  return b.result !== "OK" || mismatches === null || orphans === null ? "not_known" : "yes";
}

type ClosedWhy = "open" | "unaccounted" | "orders" | "orders_last_heard" | "running" | "no_calendar" | "unread" | "last_seen" | null;

/**
 * Whether everything is closed at the broker, read on its own from the snapshots and never from the books check
 * (that check looks at fills, so it can pass while a contract is still held). A position seen open after the close is
 * a no, from an old reading too. Nothing open is a yes only from a fresh reading that execution's own check of its
 * broker view vouches for. While a session runs, what is open now says nothing of how the night ended.
 */
function closedFact(a: MorningInput["account"], unaccounted: MorningInput["unaccounted"], night: Night): { fact: Fact; why: ClosedWhy } {
  const anyOpen = (a.positionsOpen ?? 0) > 0 || (a.workingOrders ?? 0) > 0;
  if (night.kind !== "not_known" && night.runningNow) return { fact: "not_known", why: "running" };
  if (anyOpen && night.kind === "not_known") return { fact: "not_known", why: "no_calendar" };
  if ((a.positionsOpen ?? 0) > 0) return { fact: "no", why: "open" };
  if (unaccounted.length > 0) return { fact: "no", why: "unaccounted" };
  if (a.positionsOpen === null || a.workingOrders === null) return { fact: "not_known", why: "unread" };
  // An order last heard working may have filled since: an old reading of it says neither closed nor open.
  if (a.fresh !== "yes" || a.brokerViewOk !== "yes") return { fact: "not_known", why: a.workingOrders > 0 ? "orders_last_heard" : "last_seen" };
  if (a.workingOrders > 0) return { fact: "no", why: "orders" };
  return { fact: "yes", why: null };
}

interface Finding {
  /** Of the session reported alone, while a later one runs. The rest holds now, or may. */
  ofNight?: true;
  headline: string;
  todo: string;
}

const ordersHeard = (n: number): string => `${plural(n, "order was", "orders were")} working when last heard`;

/** What was seen open, and when: a reading made before the close does not say that anything was open after it. */
const stillOpen = (a: MorningInput["account"]): string =>
  a.openSeenBeforeClose ? `${positions(a.positionsOpen!)} ${a.positionsOpen === 1 ? "was" : "were"} open when last heard, before the close` : `${positions(a.positionsOpen!)} still open after the close${a.fresh === "yes" ? "" : " when last heard"}`;

/** Every known fault, the most pressing first, and while a session runs those of the last one after all that hold now. Each is something that was read, never something that was not. */
function faultsOf(input: MorningInput, closed: { fact: Fact; why: ClosedWhy }, books: Fact): Finding[] {
  const out: Finding[] = [];
  const a = input.account;
  const heard = a.fresh === "yes" ? "" : " when last heard";
  // Said while a session runs too: this is the front page. The stop of a purchase is seen a moment after it, and one is taken off to send a sale, so that is said with it.
  const running = input.night.kind !== "not_known" && input.night.runningNow;
  const moment = running ? " Just after a purchase, or while a sale is being sent, there can be none for a moment." : "";
  // Without the calendar nothing says whether one runs, so it is no fault then: it is said under Needs you.
  if ((a.withoutStop ?? 0) > 0 && input.night.kind !== "not_known") out.push({ headline: `${positions(a.withoutStop!)} without a stop at the broker${heard || (running ? " now" : "")}`, todo: `Open Live now and check at the broker that every position has a stop.${moment}` });
  if (closed.why === "open") out.push({ headline: stillOpen(a), todo: "Open Live and check the open position at the broker." });
  if (closed.why !== "running" && input.unaccounted.includes("position")) out.push({ headline: "The broker's positions do not agree with the desk's own", todo: "Compare the positions on Live with the broker's own list." });
  if (closed.why !== "running" && input.unaccounted.includes("order")) out.push({ headline: "The broker holds an order the desk did not send", todo: "Check the open orders at the broker." });
  const ofNight = running ? ({ ofNight: true } as const) : {};
  // Under two names it is one latch: late only when no current row lists it by either.
  const late = (code: string) => input.latches.every((x) => latchName(x) !== latchName(code) || (input.latchesLate ?? []).includes(x));
  for (const [headline, over] of new Map(input.latches.map((code) => [latchHeadline(code, running && lastsOneDay(code) ? "over" : late(code) ? "late" : "on"), lastsOneDay(code)]))) out.push({ ...(over ? ofNight : {}), headline, todo: running && over ? SEE_LOSSES : SEE_LATCH });
  // Over only when every one with these words is: one that still holds is never told as past.
  const disarms = new Map<string, boolean>();
  for (const s of input.stops.events) {
    if (s.what !== "disarm" || s.by !== "system") continue;
    const since = s.since === null ? "" : s.since === "not_known" ? ", on a day this page does not know" : ` on ${nyStamp(s.since)}, and ${s.ended ? `the desk was still off for the whole of ${running ? "that" : "this"} session` : "nothing has armed it since"}`;
    const words = `${disarmWords(s.code)}${since}`;
    disarms.set(words, s.ended === true && disarms.get(words) !== false);
  }
  for (const [words, over] of disarms) out.push({ ...(over ? ofNight : {}), headline: `The desk switched trading off by itself ${words}`, todo: SEE_DISARM });
  if (input.stops.events.some((s) => s.what === "kill" && s.by === "system")) out.push({ headline: "A kill switch was set, and not by you", todo: SEE_KILL });
  if (books === "no" && input.books.state === "read" && input.books.result === NOT_FLAT) out.push({ ...ofNight, headline: "The end-of-day check found a position still held", todo: "Check the open position at the broker before the next session." });
  else if (books === "no") out.push({ ...ofNight, headline: "The books do not match the broker", todo: "Compare the books with the broker before the next session." });
  if (input.pageKnownLost === "yes") out.push({ headline: "An alert to you is known to be lost", todo: "Check that alerts reach you: one could be neither sent nor kept for later." });
  // What holds now comes before what is of the last session: the first of them has the headline.
  return [...out.filter((f) => !f.ofNight), ...out.filter((f) => f.ofNight)];
}

interface Facts {
  armed: { fact: Fact; record: Fact };
  bot: Fact;
  books: Fact;
  trades: Fact;
  closed: { fact: Fact; why: ClosedWhy };
}
interface Missing {
  what: string;
  visible: boolean;
  todo: string | null;
}

/** What was not read of a session itself, needed for its verdict and said of the last one on a closed day. */
const unseenOf = (f: Facts): string[] =>
  (
    [
      [f.armed.fact, f.armed.record === "yes" ? "whether the arming was taken up" : "whether it armed"],
      [f.trades, "its trades"],
      [f.books, "whether the books match the broker"],
      [f.bot, "whether the bot ran to its finish"],
    ] as [Fact, string][]
  ).flatMap(([fact, what]) => (fact === "yes" || fact === "no" ? [] : [what]));

/** What a night of this kind needs, and of that, what was not read: each with what is missing and what to do. */
function missingOf(input: MorningInput, facts: Facts): Missing[] {
  const { night } = input;
  const out: Missing[] = [];
  const need = (fact: Fact, what: string, todo: string | null) => {
    if (fact !== "yes" && fact !== "no") out.push({ what, visible: fact !== "not_visible", todo });
  };
  if (night.kind === "not_known") out.push({ what: "which night this is", visible: true, todo: "Open Calendar: the session calendar could not be read, so this page cannot say which night it reports." });
  if (night.kind === "session") need(facts.armed.fact, facts.armed.record === "yes" ? "whether the arming was taken up" : "whether it armed", "Open Today to see the arming: this page could not read it for this session.");
  need(input.stops.read === "yes" ? "yes" : input.stops.read === "not_visible" ? "not_visible" : "not_known", "whether anything stopped it", "Open Today to see the kill switches and the arming: this page could not read every stop.");
  if (night.kind === "session") need(facts.trades, "the night's trades", "Open Trades: this page could not count the night's trades.");
  need(facts.closed.fact, "whether everything is closed", facts.closed.why === "running" ? "Open Live: a session is running now, so this page cannot say how the night ended." : "Open Live to see positions and orders: this page could not confirm that everything is closed.");
  if (night.kind === "session") {
    need(facts.books, "whether the books match the broker", null);
    need(facts.bot, "whether the bot ran to its finish", null);
  }
  return out;
}

/**
 * The page's whole answer for one night: the verdict, what needs the owner, and the five rows. Pure: the same input
 * gives the same words.
 */
export function morningView(input: MorningInput): MorningView {
  const { night } = input;
  // The rows tell of the session reported; on a closed day, of the last one.
  const about = sessionOf(night) !== null;
  const arming = armedFact(input);
  const armed = arming.fact;
  const bot = forNight(input.botFinished, night);
  const books = booksFact(input.books, night);
  const closed = closedFact(input.account, input.unaccounted, night);
  // A count is a count only when the list was read whole and holds one.
  const tradesRead = input.trades.read === "yes" && count(input.trades.count) !== null;
  const trades: Fact = tradesRead ? "yes" : input.trades.read === "not_visible" ? "not_visible" : "not_known";

  const faults = faultsOf(input, closed, books);
  const facts: Facts = { armed: arming, bot, books, trades, closed };
  const missing = missingOf(input, facts);
  const ownStops = input.stops.events.flatMap((s) => (s.by === "owner" && !(s.what === "disarm" && s.openingRow) ? [{ what: s.what, standing: s.standing, since: s.since ?? null, engine: s.what === "kill" ? s.engine : null }] : []));
  const ordersLeft = closed.why === "orders" ? `Open Live: ${orders(input.account.workingOrders!)} still working at the broker after the close.` : closed.why === "orders_last_heard" ? `Open Live: ${ordersHeard(input.account.workingOrders!)}.` : null;
  const testFailed = about && input.oneContractTest === "failed" ? "The one-contract test failed: its cause must be found and fixed before the next session, and before the desk is switched on again." : null;
  const bare = night.kind === "not_known" && (input.account.withoutStop ?? 0) > 0 ? `Open Live: ${positions(input.account.withoutStop!)} without a stop at the broker when last read.` : null;
  // Not known must not look like none missing, and an old row's "none" is not known now.
  const unseenStops = night.kind !== "not_known" && night.runningNow && (input.account.withoutStop === null || (input.account.withoutStop === 0 && input.account.fresh !== "yes")) ? "Open Live: this page could not see whether every open position has a stop at the broker." : null;
  const now = (input.now ?? []).map(nowWords);
  const extras = [...new Set([bare, unseenStops, ordersLeft, testFailed, autoTodo(input), ...now.map((n) => n.todo)])].filter((x): x is string => x !== null);

  let verdict: MorningView["verdict"];
  let needsYou: string[];
  let needsNote = "Nothing seen here needs you.";
  // Those still in force are the ones to tell of; one that is over only when none is. A disarm is over too once a
  // newer yes is in force; a kill is not, for it blocks an automatic arming as well.
  // The answer must say that one stands. A late answer may be from before the stop, so its yes is not taken as newer.
  const renewed = YES_IN_FORCE.includes(input.auto) && input.autoSaid.granted === true;
  const inForce = ownStops.filter((s) => s.standing && !(s.what === "disarm" && renewed));
  const told = inForce.length > 0 ? inForce : ownStops;
  const killed = told.length > 0 && told.every((s) => s.what === "kill");
  const names = (stops: typeof ownStops): string[] => [...new Set(stops.flatMap((s) => (s.engine === null ? [] : [label(s.engine)])))];
  // One engine's switch is that engine's alone: the desk is off only by the root switch or a disarm.
  // The day of one that is older than the session, always: the first of them, when they are not all of one day.
  const days = [...new Set(told.map((s) => s.since))];
  const oldest = days.filter((x) => x !== null).sort()[0];
  const when = oldest === undefined ? "" : `${days.length > 1 ? ", first" : ""} on ${nyStamp(oldest)}`;
  const ownWords = `${!killed ? "You switched trading off" : told.some((s) => s.engine === null) ? "You set a kill switch" : `You set the kill switch of ${list(names(told))}`}${when}`;
  const rootKill = inForce.some((s) => s.what === "kill" && s.engine === null);
  // Whether a disarm still holds is known only from an answer that says automatic arming is off: a newer yes would have ended it.
  const mayBeOver = inForce.some((s) => s.what === "disarm") && !rootKill && input.auto !== "off";
  const autoNote = ownStops.length === 0 || (inForce.length > 0 && renewed && !NOT_ON.includes(input.auto)) ? "" : autoNoteOf(input);
  // A stop that is over: what it was and what became of it, beside the verdict the night has without it.
  const over = ownStops.length === 0 || inForce.length > 0 ? "" : `${ownWords}, and ${ownStops.some((s) => s.standing) ? "you have given a new yes since" : "that stop is no longer on"}.${autoNote}`;
  const after = over === "" ? "" : ` ${over}`;
  const ownNow = over !== "" ? over : `${ownWords}${mayBeOver ? "" : killed ? ", and it is still on" : ", and it is still off"}.${autoNote}`;
  const stopNow = mayBeOver
    ? "It is on record."
    : inForce.some((s) => s.engine === null)
      ? "It is still on: the desk opens no trade until you lift it."
      : `It is still on: ${list(names(inForce))} ${names(inForce).length === 1 ? "opens" : "open"} no trade until you lift it. An engine's switch stops that engine only.`;
  const ownStop = `${stopNow}${autoNote}`;
  // On a closed day: the last session, and what is known and not known of it, whichever verdict that day has.
  const unseen = unseenOf(facts);
  // Each "no" of the night that is no fault in itself. Nothing below may leave one out: a stop of the owner's, a closed
  // day or something that could not be read is told beside it, never in its place.
  const strays = (input.stops.unplaced ?? []).map((s) => ` ${stopWords(s)} on ${nyStamp(s.day)}. It lasted into this session, and this page cannot say which night it belongs to.`);
  const stray = [...new Set(strays)].join("");
  const didNotFinish = bot === "no" ? "The bot did not run to its finish" : null;
  const stillWorking = closed.fact === "no" && closed.why === "orders" ? "Orders are still working after the close" : null;
  const notTakenUp = arming.record === "yes" && armed === "no" ? "The arming on record for it was not taken up" : null;
  const askBot = bot === "no" ? ["Find out why the bot stopped before its finish: this console does not show the reason yet."] : [];
  // A stop of his that still holds is reason enough: it is said that nothing armed, and he is not asked why.
  const askArm = armed === "no" && inForce.length === 0 ? [input.whyNotArmed ? `It did not arm. ${input.whyNotArmed}` : `Find out why it did not arm${ownStops.length === 0 ? "" : ", unless your own stop is the reason"}: this console does not show the reason yet.`] : [];
  const said = (...words: (string | null)[]): string => words.flatMap((w) => (w === null ? [] : [` ${w}.`])).join("");
  const lastOne =
    night.kind !== "closed"
      ? ""
      : night.lastSession === null
        ? "The last session is not in the calendar read here."
        : `The last session was ${nyStamp(night.lastSession)}.${arming.record === "no" ? " No arming is on record for it." : ""}${unseen.length > 0 ? ` This page could not see ${list(unseen)}, so do not count that session as checked.` : ""}${said(notTakenUp, didNotFinish, stillWorking)}`;
  if (lastOne !== "" && unseen.length > 0) needsNote = "Nothing seen here needs you, but this page could not check the whole of the last session.";
  if (faults.length > 0) {
    // With no fault of the night that still holds, one of a later day that does has the headline. When it was made is said below.
    const lead = (faults[0]!.ofNight ? (input.now ?? []).map(nowFault).find((x) => x !== null) : undefined) ?? faults[0]!;
    const others = faults.filter((f) => f !== lead);
    // While a session runs, what was true of the last one is told as that: "it did not arm" must not read as now.
    const running = night.kind !== "not_known" && night.runningNow;
    const ofNow = others.filter((f) => !f.ofNight).map((f) => f.headline);
    const ofNight = [...others.filter((f) => f.ofNight).map((f) => f.headline), ...[armed === "no" ? "It did not arm" : null, didNotFinish, stillWorking].filter((x): x is string => x !== null)];
    const line = (lead: string, words: string[]) => (words.length > 0 ? [`${lead}: ${words.map(lowerFirst).join("; ")}.`] : []);
    const rest = running ? [...line("Also", ofNow), ...line("In the last session", ofNight)] : line("Also", [...ofNow, ...ofNight]);
    verdict = { kind: "red", word: "Problem", headline: lead.ofNight ? `In the last session: ${lowerFirst(lead.headline)}` : lead.headline, sentence: rest.length > 0 ? rest.join(" ") : "This is a fault. What to do is under Needs you." };
    verdict.sentence += stray;
    needsYou = [...new Set([lead, ...others].map((f) => f.todo)), ...askBot];
  } else if (missing.length > 0) {
    verdict = { kind: "not_known", word: "Not known", headline: "Do not assume it worked", sentence: `${ownStops.length > 0 ? `${ownNow} ` : ""}${arming.record === "no" ? "No arming is on record for the session. " : ""}${said(notTakenUp, didNotFinish, stillWorking).trimStart()}${notTakenUp ?? didNotFinish ?? stillWorking ? " " : ""}This page could not see ${list(missing.map((m) => m.what))}.${stray}` };
    // What this console cannot show at all is said once, above: there is nothing the reader can press for it.
    needsYou = [...askBot, ...missing.flatMap((m) => (m.visible ? [m.todo ?? `This page could not read ${m.what}.`] : []))];
    needsNote = "Nothing you can do on this page. It cannot check the whole night yet, so do not count the night as checked.";
  } else if (night.kind !== "closed" && (didNotFinish !== null || stillWorking !== null)) {
    // Before the owner's own stop: that explains why nothing armed, and neither of these.
    const [first, ...rest] = [armed === "no" ? "It did not arm" : null, didNotFinish, stillWorking].filter((x): x is string => x !== null);
    verdict = { kind: "amber", word: "Check", headline: first!, sentence: `No position is open and the books match the broker.${rest.length > 0 ? ` Also: ${rest.map(lowerFirst).join("; ")}.` : ""}${ownStops.length > 0 ? ` ${ownNow}` : ""}` };
    needsYou = [...askArm, ...askBot];
  } else if (inForce.length > 0) {
    verdict = { kind: "owner_off", word: mayBeOver ? "Stopped by you" : "Off by you", headline: ownWords, sentence: `Your stop is not a fault. ${ownStop}${lastOne === "" ? (armed === "no" ? " The session did not arm." : "") : ` The market was closed. ${lastOne}`}` };
    needsYou = askBot;
  } else if (night.kind === "closed") {
    verdict = { kind: "closed", word: "Closed", headline: "No session: the market was closed", sentence: `${lastOne}${after}` };
    needsYou = askBot;
  } else if (armed === "no") {
    verdict = { kind: "amber", word: "Check", headline: "It did not arm", sentence: `No position is open and the books match the broker.${after}` };
    needsYou = askArm;
  } else {
    const closedTrades = count(input.trades.count) ?? 0;
    const as = over !== "" ? ({ kind: "own_stop", headline: "Worked, with a stop of yours" } as const) : input.engineLimitSeen ? ({ kind: "green", headline: "Worked as planned" } as const) : ({ kind: "unseen", headline: "Worked, as far as this page can still see" } as const);
    verdict = { ...as, word: "Worked", sentence: `It armed and ${closedTrades === 0 ? "took no trade" : `closed ${plural(closedTrades, "trade", "trades")}`}. Nothing is open and the books match the broker.${after}${input.engineLimitSeen ? "" : " This page can no longer see whether an engine reached its own loss limit that day."}` };
    needsYou = [];
  }
  // Said beside any verdict, each sentence once, and it changes neither the word nor the colour.
  verdict.sentence += [...new Set([...(input.stops.told ?? []).map((s) => ` ${stopWords(s)} on ${bothTimes(s.at) ?? NO_TIME}. ${ENDED_WORDS[s.ended]}`), ...now.map((n) => n.sentence)])].join("");
  // A fault's own steps come first; an order left working and a failed one-contract test are said under any verdict.
  needsYou = [...needsYou, ...extras.filter((x) => !needsYou.includes(x))];

  const noNight = night.kind === "not_known" ? { chip: NOT_KNOWN, note: "The session calendar could not be read, so the night is not known." } : { chip: NO_SESSION, note: "The market was closed." };
  const row = (key: MorningRow["key"], label: string, of: { chip: Chip; note: string }): MorningRow => ({ key, label, ...of });
  const byFact = (fact: Fact, yes: string, no: { chip: Chip; note: string }, unread: string) =>
    fact === "yes" ? { chip: YES, note: yes } : fact === "no" ? no : fact === "not_visible" ? { chip: NOT_VISIBLE, note: NOT_SHOWN } : { chip: NOT_KNOWN, note: unread };

  const a = input.account;
  const heard = a.fresh === "yes" ? "" : " when last heard";
  const closedRow: { chip: Chip; note: string } =
    (a.withoutStop ?? 0) > 0 && night.kind !== "not_known" && closed.why !== "running"
      ? { chip: chip("No", "bad"), note: `${positions(a.withoutStop!)} without a stop at the broker${heard}.` }
      : closed.why === "open"
        ? { chip: a.openSeenBeforeClose ? chip("Last seen open", "bad") : chip("No", "bad"), note: `${stillOpen(a)}.` }
        : closed.why === "unaccounted"
          ? { chip: chip("No", "bad"), note: "The broker holds something the desk's own records do not explain." }
          : closed.why === "orders_last_heard"
          ? { chip: NOT_KNOWN, note: `No position was open, but ${ordersHeard(a.workingOrders!)}, and one may have filled since.` }
          : closed.why === "orders"
          ? { chip: chip("No", "warn"), note: `No position is open, but ${orders(a.workingOrders!)} still working at the broker.` }
          : closed.why === "running"
            ? { chip: NOT_KNOWN, note: "A session is running now, so what is open now does not say how the night ended." }
            : closed.why === "no_calendar"
              ? { chip: NOT_KNOWN, note: "Something is open, and without the calendar this page cannot say whether the session is over." }
              : closed.why === "unread"
                ? { chip: NOT_KNOWN, note: "Positions and orders could not all be read." }
                : closed.why === "last_seen"
                  ? { chip: chip("Last seen", "warn", true), note: "Nothing open when last seen, but the desk could not confirm it with the broker just now." }
                  : { chip: YES, note: "No position is open, and the desk has no order left at the broker." };

  const n = count(input.trades.count);
  const tradesRow: { chip: Chip; note: string } = tradesRead
    ? n === 0
      ? { chip: chip("None", "neutral"), note: "No trade closed in this session." }
      : { chip: chip(plural(n!, "trade", "trades"), "neutral"), note: "Closed in this session. The detail is on Trades." }
    : trades === "not_visible"
      ? { chip: NOT_VISIBLE, note: NOT_SHOWN }
      : n !== null && n > 0
        ? { chip: chip(`At least ${n}`, "warn", true), note: "Not a whole count: a closed trade has no price on file, or a row could not be read. See Trades." }
        : n === 0
          ? { chip: NOT_KNOWN, note: "None was counted, but the count is not whole: a closed trade has no price on file, or a row could not be read. See Trades." }
          : { chip: NOT_KNOWN, note: "The trades could not be read." };

  const rows: MorningRow[] = [
    row("bot", "Bot ran start to finish", about ? byFact(bot, "It started and finished cleanly.", { chip: chip("No", "warn"), note: "It did not run to a clean finish." }, "Its finish could not be read for this session.") : noNight),
    row(
      "armed",
      "Armed",
      !about
        ? noNight
        : arming.record === "yes" && armed !== "yes" && armed !== "no"
          ? { chip: chip("On record", "neutral", true), note: "An arming for this session was recorded. Whether the desk took it up is not shown on this console yet." }
          : byFact(
              armed,
              "The arming for this session was recorded and taken up.",
              arming.record === "yes"
                ? { chip: chip("Not taken up", "warn"), note: input.whyNotArmed ?? "An arming was recorded, but the desk did not take it up. The reason is not shown on this console yet." }
                : { chip: chip("None on record", "warn"), note: input.whyNotArmed ?? "No arming is on record for this session. The reason is not shown on this console yet." },
              "The arming record for this session could not be read.",
            ),
    ),
    row("trades", "Trades", about ? tradesRow : noNight),
    row("closed", "Everything closed", closedRow),
    row("books", "Books match the broker", about ? byFact(books, "The end-of-day check found the books and the broker the same.", { chip: chip("No", "bad"), note: "The end-of-day check found a difference." }, "The check's result for this session could not be read whole.") : noNight),
  ];

  const test = input.oneContractTest;
  const oneContractTest: MorningLine | null = about
    ? {
        label: "One-contract test",
        ...(test === "passed"
          ? { chip: chip("Passed", "good"), note: "One contract went in and out as planned." }
          : test === "not_yet"
            ? { chip: chip("Not yet", "neutral"), note: "No trade has been through it yet." }
            : test === "failed"
              ? { chip: chip("Failed", "bad"), note: "The one contract did not go in and out as planned." }
              : test === "not_visible"
                ? { chip: NOT_VISIBLE, note: NOT_SHOWN }
                : { chip: NOT_KNOWN, note: "Its result could not be read." }),
      }
    : null;

  const lost = input.pageKnownLost;
  const pages: MorningLine = {
    label: "Alerts to you",
    ...(lost === "yes"
      ? { chip: chip("Known lost", "bad"), note: "At least one alert could be neither sent nor kept for later." }
      : lost === "no"
        ? { chip: chip("None known lost", "neutral"), note: "A lost alert cannot always be seen from here, so this is not a promise." }
        : lost === "not_visible"
          ? { chip: NOT_VISIBLE, note: NOT_SHOWN }
          : { chip: NOT_KNOWN, note: "This page could not read whether any alert was lost." }),
  };

  return { verdict, needsYou, needsNote, rowsAbout: night.kind === "closed" ? night.lastSession : null, rows, oneContractTest, pages, backup: input.backupDay ? `Last backup: ${nyStamp(input.backupDay)}.` : null };
}

/** The verdict's sentence on a page left open with no new draw: as of when it was read. */
export const lateSentence = (v: MorningView["verdict"]): string => `When last read${/^(Also|In the last session): /.test(v.sentence) ? "," : ":"} ${lowerFirst(v.sentence)} This may no longer hold.`;

/** The line under the title that names the night. */
export function nightWords(night: Night): string {
  if (night.kind === "session") return `Night of ${nyStamp(night.day)} (New York session)`;
  if (night.kind === "closed") return `${nyStamp(night.day)}: no New York session`;
  return "Which night this is could not be read";
}

/** The verdict's headline on the same page: "now" is of the moment it was read. */
export const lateHeadline = (v: MorningView["verdict"]): string => v.headline.replace(/ now$/, " when last read");
