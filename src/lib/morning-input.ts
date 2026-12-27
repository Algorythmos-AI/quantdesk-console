import type { ApiResult } from "./api";
import { KNOWN_ENGINES } from "./engines";
import { freshnessOf } from "./freshness";
import { checkReading } from "./health";
import { lastsOneDay, reportedNight, sessionOf, type CalendarDay, type Fact, type MorningInput, type Night, type NowItem, type Stop, type ToldStop, type UnplacedStop } from "./morning";
import { nyDate, nyDayBefore, nyInstant } from "./ny";
import { readAudit, readCalendar, readCalendarAhead, readControlState, readHealth, readSnapshot, readTrades } from "./reads";
import { autoOf } from "./morning-auto";
import { controlFreshness, protectionOf } from "./safety";
import { readStanding } from "./standing-read";
import type { StandingRead } from "./standing-switch";
import { stampNow } from "./stamp";
import type { AuditRow, Calendar, ControlState, Counted, HealthView, KillFile, SnapshotRow, TradesView } from "./types";

// What the morning page can take from the reads the api serves today. The night's own record (the end-of-day check of
// the books, whether the bot finished, whether an arming was taken up and why a night did not arm, the one-contract test, the backup) is not served, so
// each of those is "not visible here", whatever the reads say. The rules in lib/morning.ts then never reach "worked"
// or "check" from this file: on a session night the best it can say is "not known". When the api serves that record,
// this file fills those fields and the rules stay as they are.

/** How many audit rows the page asks for (the read's own default). "No arming" is said only when they reach back over the day. */
export const AUDIT_ROWS = 50;
/**
 * How many days behind today the page asks the calendar for: enough to reach the last session over a long weekend, and
 * fewer than the desk holds. The desk holds ten days before the UTC day it fetched on, which in the New York evening is
 * already tomorrow; a range that starts one day before what is held is refused whole.
 */
export const CALENDAR_BACK_DAYS = 7;
/** How far back the trades are asked for: as far as the calendar, so the last session before a long weekend is in it. */
export const TRADES_DAYS_BACK = CALENDAR_BACK_DAYS + 1;

type AuditList = Counted<AuditRow> & { window_ok: boolean };

/** The reads of one draw, each as it came back. */
export interface MorningReads {
  /** The draw's own time: the page's "as at". */
  atMs: number;
  control: ApiResult<ControlState>;
  audit: ApiResult<AuditList>;
  /** Every engine the desk runs: one with no answer below was not read. */
  engines: string[];
  snapshots: Record<string, ApiResult<Counted<SnapshotRow>>>;
  health: ApiResult<HealthView>;
  trades: ApiResult<TradesView>;
  /** Today and the days after it. */
  calendarAhead: ApiResult<Calendar>;
  /** The days before today. */
  calendarBack: ApiResult<Calendar>;
  /** Automatic arming, as the Switch page reads it. */
  standing: StandingRead;
}

/** The calendar's rows from both reads, each day once. */
export function calendarDays(r: Pick<MorningReads, "calendarAhead" | "calendarBack">): CalendarDay[] {
  const byDate = new Map<string, CalendarDay>();
  for (const c of [r.calendarBack, r.calendarAhead]) if (c.ok) for (const d of c.data.days) byDate.set(d.date, d);
  return [...byDate.values()];
}

const ms = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** The open and close of the session the page tells of (on a closed day, the last one), or null when there is none. */
function sessionWindow(days: readonly CalendarDay[], night: Night): { open: number; close: number } | null {
  const day = sessionOf(night);
  if (day === null) return null;
  const row = days.find((d) => d.date === day);
  const open = ms(row?.open);
  const close = ms(row?.close);
  return open === null || close === null ? null : { open, close };
}

/** The end of the New York day the night reported is of: what is written after it belongs to a later day. */
const nightEnd = (night: Night): number | null => (night.kind === "not_known" ? null : nyInstant(nyDayBefore(nyInstant(night.day, 12, 0), -1), 0, 0));

/** The audit list when it was read whole: no row skipped and its chain intact. */
const wholeAudit = (a: MorningReads["audit"]): AuditList | null => (a.ok && a.data.skipped === 0 && a.data.window_ok ? a.data : null);

/** Whether the audit rows read reach back before `sinceMs`: fewer rows than were asked for is the whole list. */
function auditReaches(a: AuditList, sinceMs: number): boolean {
  if (a.rows.length < AUDIT_ROWS) return true;
  const oldest = Math.min(...a.rows.map((r) => ms(r.ts) ?? -Infinity));
  return oldest < sinceMs;
}

/**
 * Whether trading was armed for the session, from the control state's arming record and the audit list's arm rows
 * only. A snapshot row's own `armed` is the engine saying it is up and may trade: it is not read here.
 *
 * Yes: an arming made on the session's New York day before its close (one is made and ends on one New York day) that
 * was still in force at the open. One that a disarm of its account, or its own end, had ended by then is not the
 * session's. Its end is only in the control state, and only while it is the account's newest: after that, one made by
 * hand before the open is not known. The api itself arms after the open. A kill set and cleared ends no arming by
 * hand, at the api or at the order service. No: the control state is current, the audit list was read whole and reaches
 * back over the day, and neither holds one. Anything else is not known.
 */
function armingOf(r: MorningReads, night: Night, window: { open: number; close: number } | null): MorningInput["armRecordInControl"] {
  const day = sessionOf(night);
  if (day === null || window === null) return { fact: "not_known", day: null };
  const ofSession = (iso: string) => {
    const t = ms(iso);
    return t !== null && nyDate(t) === day && t < window.close;
  };
  const rows = r.audit.ok ? r.audit.data.rows : [];
  const served = r.control.ok ? r.control.data.arms.flatMap((a) => (a.record === null ? [] : [{ account_ref: a.account_ref, seq: a.seq, at: a.record.issued_at, until: ms(a.record.expires_at) }])) : [];
  const listed = rows.filter((row) => row.action === "arm").map((row) => ({ account_ref: row.account_ref, seq: row.seq, at: row.ts, until: served.find((a) => a.seq === row.seq)?.until ?? null }));
  type Arming = (typeof served | typeof listed)[number];
  const disarmed = (a: Arming) =>
    rows.some((x) => x.action === "disarm" && x.account_ref === a.account_ref && (a.seq === null ? ms(x.ts)! > ms(a.at)! : x.seq > a.seq) && ms(x.ts) !== null && ms(x.ts)! <= window.open);
  const atOpen = [...served, ...listed]
    .filter((a) => ofSession(a.at) && !disarmed(a))
    .map((a): Fact => (ms(a.at)! >= window.open ? "yes" : a.until === null ? "not_known" : a.until > window.open ? "yes" : "no"));
  if (atOpen.includes("yes")) return { fact: "yes", day };
  if (atOpen.includes("not_known")) return { fact: "not_known", day };
  const audit = wholeAudit(r.audit);
  const controlCurrent = r.control.ok && controlFreshness(r.control.data.as_of, new Date(r.atMs)).state === "fresh";
  return { fact: controlCurrent && audit !== null && auditReaches(audit, nyInstant(day, 0, 0)) ? "no" : "not_known", day };
}

/** The two names the audit list gives a disarm or a kill. Any other is somebody this page does not know: not known, never blamed. */
const OWNER = "owner";
const DESK = "execution";
/** The name the api gives an automatic arming (its `AUTO_ACTOR`). */
const AUTO = "auto.standing";
const newestFirst = (rows: readonly AuditRow[]) => [...rows].sort((a, b) => b.seq - a.seq);
/** Whether the audit list holds an arming of the same account before this row. */
const armedBefore = (rows: readonly AuditRow[], x: AuditRow) => rows.some((y) => y.action === "arm" && y.account_ref === x.account_ref && y.seq < x.seq);
/** An arming of the account that a disarm row stopped. */
const armsAgain = (x: AuditRow) => (y: AuditRow): boolean => y.action === "arm" && y.account_ref === x.account_ref;
/** When the first later row that `ends` it was written: null while nothing has, so it still stands. */
const endedAt = (rows: readonly AuditRow[], x: AuditRow, ends: (y: AuditRow) => boolean): number | null => {
  const later = rows.filter((y) => y.seq > x.seq && ends(y)).sort((a, b) => a.seq - b.seq)[0];
  return later ? ms(later.ts) : null;
};

/**
 * The stops and kills that count for the session, and whether they could all be read.
 *
 * Standing now, from the control state: a disarm with the desk's own reason code is the desk's; a disarm marked as
 * the owner's is taken as the owner's only when the audit list agrees (its newest arm or disarm row for the account is
 * the owner's disarm, with an arming before it). A journal is first made with a disarm row marked as the owner's that
 * nobody decided, and nothing served says which row that is: without an arming before it a disarm is not counted,
 * and the stops are not known. A kill in force is the owner's when the audit row that set it says so; else not known.
 * A disarm execution could not report is only in its snapshot rows, so those are read too.
 *
 * Ended since, from the audit list: a stop counts when it was in force during the session, whenever it was set, and
 * the desk's own also when it came after the close. The audit row's reason is not among the fields read here.
 *
 * An automatic arming comes after the open, so a stop of the evening before is still in force then. One from before
 * the open that a newer yes had replaced when the session armed by itself is no stop of the session (`replaced`): the
 * night before tells of it, or this one when it was made on the session's own New York day (`told`), as any other
 * stop of that morning that was over by the open. An arming by hand after the open is another matter: whatever was on
 * after the open until then stopped the session, a yes in between or not.
 * One of a day before that was ended so cannot be placed: the stops are then not known, and it is told of with its day
 * (`unplaced`). Every stop that is older than the session carries its day. A fault of the desk's lasts until
 * something arms it, whatever yes was given.
 *
 * A kill in the list that nothing cleared, while the control state shows none, was ended on the server: that leaves no
 * row, so it is told and the stops are not known. The api grants no yes and arms nothing while a kill is on, so a row
 * of either says that it was over by then.
 *
 * A stop of a day after the night's is no part of it: one that still holds is told as of now (`now`).
 */
function stopsOf(r: MorningReads, night: Night, window: { open: number; close: number } | null): { stops: MorningInput["stops"]; now: NowItem[] } {
  const events: Stop[] = [];
  let known = true;
  const audit = wholeAudit(r.audit);
  // Without the audit list nothing below can be told the owner's from the desk's: each such place then says not known.
  const rows = audit ? newestFirst(audit.rows) : [];
  const day = sessionOf(night);
  const dayStart = day === null ? null : nyInstant(day, 0, 0);
  /** The day of a disarm that is older than the session, else null. */
  const dated = (t: number): string | null => (dayStart !== null && t < dayStart ? nyDate(t) : null);
  const sinceOf = (t: number | null): { since?: string } => (t === null || dated(t) === null ? {} : { since: dated(t)! });
  const unplaced: UnplacedStop[] = [];
  const told: ToldStop[] = [];
  const now: NowItem[] = [];
  const end = nightEnd(night);
  const isLater = (t: number | null): boolean => t !== null && end !== null && t >= end;
  const by = (x: AuditRow): ToldStop["by"] => (x.actor === OWNER ? "owner" : x.actor === DESK ? "system" : null);
  // The owner's disarm with no arming before it may be the row a journal opens with: nobody's decision, so not told.
  const opensJournal = (x: AuditRow): boolean => x.action === "disarm" && x.actor === OWNER && !armedBefore(rows, x);
  /**
   * Whether a yes that stood at the end of the night's day had overtaken this disarm of his, and only a stop of a later
   * day has ended that yes since. The disarm is then over: what holds now is the later stop.
   */
  const overtaken = (x: AuditRow): boolean => {
    const ofYes = rows.find((y) => y.seq > x.seq && !isLater(ms(y.ts)) && (["disarm", "standing_grant", "standing_revoke"].includes(y.action) ? y.account_ref === null || y.account_ref === x.account_ref : y.action === "kill"));
    return ofYes?.action === "standing_grant" && rows.some((y) => isLater(ms(y.ts)) && ((y.action === "disarm" && y.account_ref === x.account_ref) || y.action === "kill"));
  };
  /** The newest kill or clear of one switch. */
  const newestOf = (scope: KillScope) => rows.find((x) => (x.action === "kill" || x.action === "kill_clear") && sameScope(x, scope));
  /** What replaced a stop from before the open: the automatic arming, or a yes on a day that nothing armed; else null. */
  const replaced = (x: Pick<AuditRow, "ts" | "seq" | "account_ref">): "armed" | "yes" | null => {
    const t = ms(x.ts);
    if (t === null || window === null || dayStart === null || t >= window.open) return null;
    const later = rows.filter((y) => y.seq > x.seq && (x.account_ref === null || y.account_ref === x.account_ref));
    const armings = later.filter((y) => y.action === "arm" && ms(y.ts) !== null && ms(y.ts)! >= dayStart && ms(y.ts)! <= window.close);
    const first = armings.at(-1);
    // The api arms by itself only under a yes and with no kill on, and a disarm or a kill ends every yes: that arming
    // says by itself that a newer yes was given and that the stop was over.
    if (first) return first.actor === AUTO ? "armed" : null;
    return later.some((y) => y.action === "standing_grant" && ms(y.ts) !== null && ms(y.ts)! <= window.open) ? "yes" : null;
  };

  if (!r.control.ok || controlFreshness(r.control.data.as_of, new Date(r.atMs)).state !== "fresh") known = false;
  if (r.control.ok) {
    for (const arm of r.control.data.arms) {
      if (!arm.disarm) continue;
      if (arm.disarm.reason_code !== "OWNER") {
        const t = ms(arm.disarm.ts);
        if (isLater(t)) now.push({ what: "disarm", by: "system", engine: null, code: arm.disarm.reason_code, at: arm.disarm.ts });
        else events.push({ what: "disarm", by: "system", code: arm.disarm.reason_code, since: t === null ? "not_known" : dated(t) });
        continue;
      }
      const own = rows.filter((x) => x.account_ref === arm.account_ref && (x.action === "arm" || x.action === "disarm"));
      const newest = own[0];
      if (newest?.action === "disarm" && (replaced(newest) || (isLater(ms(newest.ts)) && !opensJournal(newest)))) continue;
      if (newest && newest.action === "disarm" && newest.actor === OWNER && armedBefore(rows, newest)) events.push({ what: "disarm", by: "owner", openingRow: false, standing: !overtaken(newest), ...sinceOf(ms(newest.ts)) });
      else known = false;
    }
    const { root, engines } = r.control.data.kill;
    // The api repeats a root kill on every engine, marked as the root's: it is one switch, read at the root.
    const kills: [KillScope, { state: number | null; unreadable: boolean }][] = [[{ engine: null }, root], ...Object.entries(engines).flatMap(([engine, f]): [KillScope, typeof f][] => (f.source === "root" ? [] : [[{ engine }, f]]))];
    for (const [scope, file] of kills) {
      if (file.unreadable) known = false;
      else if (file.state !== null) {
        // The newest kill or clear for this switch: a clear on top of the kill that set it leaves who set what is in force unsaid.
        const newest = newestOf(scope);
        if (newest?.action === "kill" && isLater(ms(newest.ts))) now.push({ what: "kill", by: by(newest), engine: scope.engine, code: null, at: newest.ts });
        else if (newest && newest.action === "kill" && newest.actor === OWNER) events.push({ what: "kill", by: "owner", engine: scope.engine, standing: true, ...sinceOf(ms(newest.ts)) });
        else known = false;
      }
    }
  }
  // The row carries no day for a code, and the list as read here gives no reason, so the two are matched by day only:
  // a desk disarm of the session is the code's. An older one is, when it is the only one that no arming has ended and
  // the code the only one with no disarm of its own. Otherwise it may be another fault: the code's day is not known.
  const matched = new Set<number>();
  const snapshotRows = Object.values(r.snapshots).flatMap((s) => (s.ok ? s.data.rows : []));
  const toldCode = (code: string): boolean => events.some((e) => e.what === "disarm" && e.by === "system" && e.code === code) || now.some((n) => n.what === "disarm" && n.code === code);
  const controlHas = (x: AuditRow): boolean => r.control.ok && r.control.data.arms.some((a) => a.account_ref === x.account_ref && a.disarm && a.disarm.reason_code !== "OWNER") && rows.find((y) => y.action === "disarm" && y.account_ref === x.account_ref) === x;
  const byControl = new Set(snapshotRows.flatMap((s) => s.state.disarmed_codes ?? []).filter(toldCode));
  /** How many codes of an account have no disarm in the control state. */
  const loose = (account: string): number => new Set(snapshotRows.flatMap((s) => (s.account_ref === account ? (s.state.disarmed_codes ?? []).filter((c) => c !== "OWNER" && !byControl.has(c)) : []))).size;
  for (const row of snapshotRows) {
    for (const code of row.state.disarmed_codes ?? []) {
      if (code === "OWNER" || toldCode(code)) continue;
      const own = rows.filter((x) => x.action === "disarm" && x.actor === DESK && x.account_ref === row.account_ref);
      const unended = own.filter((x) => endedAt(rows, x, armsAgain(x)) === null);
      // An arming was recorded since and the code is still there: the newest of them is the one it can be.
      const candidates = unended.length > 0 ? unended : own.slice(0, 1);
      for (const x of candidates) matched.add(x.seq);
      if (candidates.length > 0 && candidates.every((x) => isLater(ms(x.ts)))) {
        now.push({ what: "disarm", by: "system", engine: null, code, at: candidates[0]!.ts });
        continue;
      }
      const inSession = candidates.some((x) => ms(x.ts) !== null && !isLater(ms(x.ts)) && dated(ms(x.ts)!) === null);
      const fits = unended.filter((x) => !controlHas(x));
      const only = fits.length === 1 && loose(row.account_ref) === 1 ? ms(fits[0]!.ts) : null;
      events.push({ what: "disarm", by: "system", code, since: inSession ? null : ((only !== null && dated(only)) || "not_known") });
    }
  }

  if (window !== null && dayStart !== null && night.kind !== "not_known") {
    if (audit === null || !auditReaches(audit, dayStart)) known = false;
    // While a later session runs, a switch cleared today is that session's.
    const until = night.runningNow ? nyInstant(nyDate(r.atMs), 0, 0) : r.atMs;
    /** Whether a stop of a day before was ended inside the session, by nothing that says which night it belongs to. */
    const stray = (t: number, ended: number | null) => dated(t) !== null && ended !== null && ended > window.open && ended <= window.close;
    const tell = (x: AuditRow, ended: ToldStop["ended"]) => told.push({ what: x.action === "kill" ? "kill" : "disarm", by: by(x), engine: x.engine, at: x.ts, ended });
    /** A stop that was over when the session began or armed: told by the night whose own New York day holds it. */
    const tellMorning = (x: AuditRow, t: number, how: ToldStop["ended"]) => {
      if (dated(t) === null && !matched.has(x.seq) && !opensJournal(x)) tell(x, how);
    };
    /** Whether an arming by hand followed it by the open. */
    const byHand = (x: AuditRow): boolean => rows.some((y) => y.seq > x.seq && y.action === "arm" && y.actor !== AUTO && ms(y.ts) !== null && ms(y.ts)! <= window.open);
    /**
     * The kill file of an audit row's switch, when the control state is newer than the row. The api reads an engine with
     * the root's file: under a kill of the root alone (source "root") the engine has no file of its own.
     */
    const fileOf = (x: AuditRow): KillFile | null => {
      if (!r.control.ok || (ms(r.control.data.as_of) ?? -Infinity) < ms(x.ts)!) return null;
      const { root, engines } = r.control.data.kill;
      if (x.engine === null) return root;
      const own = Object.hasOwn(engines, x.engine) ? engines[x.engine]! : null;
      return own?.source === "root" && !own.unreadable ? { state: null, unreadable: false } : own;
    };
    /** A kill of the night with one of a later day on top: nothing shows that it ended, so it is told as one that holds. */
    const under = (x: AuditRow, t: number) => {
      if (x.actor === OWNER) events.push({ what: "kill", by: "owner", engine: x.engine, standing: true, ...sinceOf(t) });
      else known = false;
    };
    for (const x of [...rows].reverse()) {
      const t = ms(x.ts);
      if (t === null || (x.action === "kill_clear" ? t > until : t > r.atMs)) continue;
      if (x.action === "disarm") {
        const ended = endedAt(rows, x, armsAgain(x));
        if (isLater(t)) {
          // One of a later day is told while it holds: until something arms, and his own until a new yes too.
          const renewed = x.actor !== DESK && rows.some((y) => y.seq > x.seq && y.action === "standing_grant" && y.account_ref === x.account_ref);
          if (ended === null && !renewed && !matched.has(x.seq) && !controlHas(x) && !opensJournal(x)) now.push({ what: "disarm", by: by(x), engine: null, code: null, at: x.ts });
          continue;
        }
        // One that ended by the open did not touch the session.
        if (ended !== null && ended <= window.open) {
          tellMorning(x, t, "by_hand");
          continue;
        }
        const over = replaced(x);
        // A yes alone does not end a fault of the desk's: where nothing armed, it was still off for the whole session.
        if (over === "armed" || (over === "yes" && x.actor !== DESK)) {
          tellMorning(x, t, over);
          continue;
        }
        // The control state holds only the account's newest disarm, read above. An older one that no arming has ended
        // is under it, and only this list tells of it: the owner's disarm on top of the desk's own does not undo it.
        if (ended === null && !rows.some((y) => y.seq > x.seq && y.action === "disarm" && y.account_ref === x.account_ref)) continue;
        // Told already, with its code.
        if (matched.has(x.seq)) continue;
        if (stray(t, ended)) {
          known = false;
          if (!opensJournal(x)) unplaced.push({ what: "disarm", by: by(x), engine: null, day: dated(t)! });
        } else if (x.actor === DESK) {
          const since = dated(t);
          if (!events.some((e) => e.what === "disarm" && e.by === "system" && e.since === since && (!e.ended || ended !== null))) events.push({ what: "disarm", by: "system", code: null, since, ...(ended !== null ? { ended: true } : {}) });
        } else if (t <= window.close || (ended === null && !rows.some((y) => y.seq > x.seq && y.action === "disarm" && y.account_ref === x.account_ref && !isLater(ms(y.ts))))) {
          // One made after the close still counts while it holds, as it does when the control state tells of it: here
          // one of a later day is on top of it.
          if (x.actor === OWNER && armedBefore(rows, x)) events.push({ what: "disarm", by: "owner", openingRow: false, standing: ended === null && !overtaken(x), ...sinceOf(t) });
          else known = false;
        }
      } else if (x.action === "kill" && !isLater(t)) {
        const ended = endedAt(rows, x, (y) => y.action === "kill_clear" && sameSwitch(x, y));
        const over = replaced(x);
        if (ended === null) {
          const file = fileOf(x);
          const shut = endedAt(rows, x, (y) => y.action === "arm" || y.action === "standing_grant");
          if (file === null || file.unreadable) known = false;
          else if (file.state !== null) {
            // Still on. The control state above tells of the newest of its switch.
            const newest = newestOf({ engine: x.engine });
            if (newest !== x && isLater(ms(newest?.ts ?? null))) under(x, t);
          } else if (shut !== null && shut <= window.open) tellMorning(x, t, over ?? (byHand(x) ? "by_hand" : "lifted"));
          else {
            known = false;
            tell(x, "server");
          }
          continue;
        }
        if (t > window.close) continue;
        if (ended <= window.open) {
          tellMorning(x, t, over ?? (byHand(x) ? "by_hand" : "lifted"));
          continue;
        }
        if (over !== null) {
          tellMorning(x, t, over);
          continue;
        }
        if (stray(t, ended)) {
          known = false;
          unplaced.push({ what: "kill", by: by(x), engine: x.engine, day: dated(t)! });
        } else if (x.actor === OWNER) events.push({ what: "kill", by: "owner", engine: x.engine, standing: false, ...sinceOf(t) });
        else known = false;
      } else if (x.action === "kill_clear" && t > window.open) {
        // What it ended was on: with no kill of that switch just before it in the list, nothing says since when, or by whom.
        const before = rows.find((y) => y.seq < x.seq && (y.action === "kill" || y.action === "kill_clear") && sameSwitch(x, y));
        if (before?.action !== "kill") known = false;
      }
    }
  }
  return { stops: { read: known ? "yes" : "not_known", events: distinct(events), ...(unplaced.length > 0 ? { unplaced } : {}), ...(told.length > 0 ? { told } : {}) }, now };
}

/** Every code the snapshot rows list in one place, once, in the order met. */
const rowCodes = (r: MorningReads, of: (row: SnapshotRow) => readonly string[]): string[] => [...new Set(Object.values(r.snapshots).flatMap((s) => (s.ok ? s.data.rows.flatMap((row) => [...of(row)]) : [])))];

type KillScope = { engine: string | null };
/** An audit kill row names its switch by scope and engine: the root switch has no engine. */
const sameScope = (x: AuditRow, scope: KillScope): boolean => (scope.engine === null ? x.engine === null && (x.scope === null || x.scope === "root") : x.engine === scope.engine);

/** Two audit rows of one kill switch. */
const sameSwitch = (x: AuditRow, y: AuditRow): boolean => sameScope(y, { engine: x.engine });

/** Each stop once: the same stop can be read from the control state and from the audit list. */
const distinct = (events: Stop[]): Stop[] => [...new Map(events.map((e) => [JSON.stringify(e), e])).values()];

/** Execution's own entry in the health read. */
const executionOf = (r: MorningReads) => (r.health.ok ? r.health.data.services.find((s) => s.service === "execution") : undefined);

/**
 * What is open now, from the snapshot rows. Per account, what is open is the larger of the instruments the engines
 * list and what the broker itself counts, so a position no engine lists is still open. "Nothing open" is a number only
 * when every engine was read whole and every row carries the broker's count, and the rows of one account agree on it;
 * else null. A current row made before the close is not a reading of after it, so it counts for neither. A position
 * that was seen is counted even when another read failed, and `openSeenBeforeClose` says that no reading that shows it
 * was made after the close. A position with no stop is one an engine lists as not protected at the broker; of a
 * position no engine lists, the stop is not known.
 */
function accountOf(r: MorningReads, window: { open: number; close: number } | null): MorningInput["account"] {
  let complete = true;
  let allFresh = true;
  let workingOrders = 0;
  let withoutStop = 0;
  let stopsKnown = true;
  const openSeen: boolean[] = [];
  const byAccount = new Map<string, { listed: Set<string>; broker: Set<number | null> }>();
  for (const engine of r.engines) {
    const read = r.snapshots[engine];
    if (!read?.ok || read.data.rows.length === 0 || read.data.skipped > 0) complete = false;
    if (!read?.ok) continue;
    for (const row of read.data.rows) {
      const fresh = freshnessOf({ ageS: row.age_s, stale: row.stale }).state === "fresh";
      const madeAt = ms(row.as_of);
      if (fresh && window !== null && (madeAt === null || madeAt < window.close)) {
        complete = false;
        continue;
      }
      if (!fresh) allFresh = false;
      const acc = byAccount.get(row.account_ref) ?? { listed: new Set<string>(), broker: new Set<number | null>() };
      byAccount.set(row.account_ref, acc);
      for (const p of row.state.positions) {
        acc.listed.add(p.occ ?? p.symbol);
        const stop = protectionOf(p);
        if (stop === "bare") withoutStop += 1;
        // Flagged as protected with no stop order named: Live calls that not confirmed.
        if (stop === "unconfirmed") stopsKnown = false;
      }
      acc.broker.add(row.account.brokerPositionCount);
      if (row.state.positions.length > 0 || (row.account.brokerPositionCount ?? 0) > 0) openSeen.push(window === null || (madeAt !== null && madeAt >= window.close));
      workingOrders += row.state.working_orders.length;
    }
  }
  let open = 0;
  for (const acc of byAccount.values()) {
    const counts = [...acc.broker].filter((n) => n !== null);
    const broker = counts.length > 0 ? Math.max(...counts) : null;
    // Two rows that disagree: the larger is what may be open, and "nothing open" is not known.
    if (acc.broker.size !== 1 || broker === null) complete = false;
    if ((broker ?? 0) > acc.listed.size) stopsKnown = false;
    open += Math.max(acc.listed.size, broker ?? 0);
  }
  const anyRow = byAccount.size > 0;
  const ex = executionOf(r);
  // Its view of the broker is current, and its records agree with what it sees there.
  const checks = (["broker_view", "reconcile"] as const).map((name) => (ex ? checkReading(ex, name) : null));
  return {
    positionsOpen: open > 0 ? open : complete && anyRow ? 0 : null,
    withoutStop: withoutStop > 0 ? withoutStop : complete && anyRow && stopsKnown ? 0 : null,
    workingOrders: workingOrders > 0 ? workingOrders : complete && anyRow ? 0 : null,
    fresh: !anyRow ? "not_known" : allFresh ? "yes" : "no",
    brokerViewOk: checks.some((c) => c?.kind === "sent" && c.status !== "ok") ? "no" : checks.every((c) => c?.kind === "sent") ? "yes" : "not_known",
    openSeenBeforeClose: openSeen.length > 0 && !openSeen.includes(true),
  };
}

const POSITION_FINDINGS: readonly string[] = ["UNKNOWN_POSITION", "SHORT_POSITION", "POSITION_SHORTFALL"];
/** What execution's check against the broker found and could not explain. A finding it has not confirmed has another name. */
function unaccountedOf(r: MorningReads): MorningInput["unaccounted"] {
  const codes = rowCodes(r, (row) => row.state.health.codes);
  return [...(codes.some((c) => POSITION_FINDINGS.includes(c)) ? (["position"] as const) : []), ...(codes.includes("UNKNOWN_ORDER") ? (["order"] as const) : [])];
}

const PAGE_LOST = "PAGE_LOST";

/**
 * Whether an alert to the owner is known to be lost: any service's check says so, or a row holds entries off for it.
 * "No" is only that execution's alert check and the api's record of lost alerts were both read and are OK, which the
 * page words short of a promise.
 */
function pageLostOf(r: MorningReads): Fact {
  const ex = executionOf(r);
  const pager = ex ? checkReading(ex, "pager") : null;
  const api = r.health.ok ? r.health.data.api.checks : [];
  const lostInCheck = [...api, ...(r.health.ok ? r.health.data.services.flatMap((s) => [s, ...(s.checks ?? [])]) : [])].some((c) => c.code === PAGE_LOST);
  const record = api.filter((c) => c.name === "page_record");
  if (lostInCheck || rowCodes(r, (row) => row.state.entries_off_codes ?? []).includes(PAGE_LOST)) return "yes";
  return pager?.kind === "sent" && pager.status === "ok" && record.length > 0 && record.every((c) => c.status === "ok") ? "no" : "not_known";
}

/** The trades closed on the session's New York day: a count. It is whole only when no closed trade is unpriced or unread. */
function tradesOf(r: MorningReads, night: Night): MorningInput["trades"] {
  const day = sessionOf(night);
  if (!r.trades.ok || day === null) return { read: "not_known", count: null };
  const t = r.trades.data;
  const count = t.trades.filter((x) => {
    const at = ms(x.closedAt);
    return at !== null && nyDate(at) === day;
  }).length;
  const unread = t.trades.some((x) => ms(x.closedAt) === null);
  return { read: t.skipped === 0 && t.unpriced === 0 && !unread ? "yes" : "not_known", count };
}

/**
 * The latch codes the rows list, in the order met: the night's, and those of a later day. A row that is late still says
 * a latch that tripped. The day is the row's own, not the draw's: a loss limit that lasts one day, listed by a row made
 * after the night's day, is that later day's. The week's and the standing latches carry no day, so they stay the night's.
 */
function latchesOf(r: MorningReads, night: Night): { night: string[]; late: string[]; now: NowItem[] } {
  const end = nightEnd(night);
  const later = (row: SnapshotRow) => end !== null && (ms(row.as_of) ?? -Infinity) >= end;
  const now = new Map<string, NowItem>();
  for (const row of Object.values(r.snapshots).flatMap((s) => (s.ok ? s.data.rows : []))) if (later(row)) for (const code of row.state.latches) if (lastsOneDay(code)) now.set(code, { what: "latch", code, at: row.as_of });
  const ofNight = (row: SnapshotRow) => row.state.latches.filter((code) => !(later(row) && lastsOneDay(code)));
  const current = rowCodes(r, (row) => (freshnessOf({ ageS: row.age_s, stale: row.stale }).state === "fresh" ? ofNight(row) : []));
  const listed = rowCodes(r, ofNight);
  return { night: listed, late: listed.filter((code) => !current.includes(code)), now: [...now.values()] };
}

/**
 * Whether the reads still say that no engine reached its own loss limit on the session's day (`latchesOf` says when one
 * did). Every engine's rows, all made on that day after the close, do. Once that day is over only the trades can: an
 * engine that sold nothing lost nothing. The api dates a trade by its last fill and past its limit leaves out the oldest,
 * so one closed after that day may hide a part sold on it: then it is not known either. A limit is not worked out from a trade's result here: execution counts part
 * sales too, by the limits of the arming it had.
 */
function engineLimitSeenOf(r: MorningReads, night: Night, window: { open: number; close: number } | null, trades: MorningInput["trades"]): boolean {
  const end = nightEnd(night);
  if (night.kind !== "session" || window === null || end === null) return false;
  const ofTheDay = (row: SnapshotRow) => ms(row.as_of) !== null && ms(row.as_of)! >= window.close && ms(row.as_of)! < end;
  const rowsTell = r.engines.length > 0 && r.engines.every((e) => {
    const read = r.snapshots[e];
    return read?.ok === true && read.data.skipped === 0 && read.data.rows.length > 0 && read.data.rows.every(ofTheDay);
  });
  const dayStart = nyInstant(night.day, 0, 0);
  return rowsTell || (trades.read === "yes" && r.trades.ok && r.trades.data.open === 0 && r.trades.data.trades.every((x) => (ms(x.closedAt) ?? Infinity) < dayStart));
}

/** The pure step: the reads of one draw as the closed input of the rules. Nothing is read here and no clock is looked at. */
export function morningInput(r: MorningReads): MorningInput {
  const days = calendarDays(r);
  const night = reportedNight(days, r.atMs);
  const window = sessionWindow(days, night);
  const latches = latchesOf(r, night);
  const { stops, now: stopsNow } = stopsOf(r, night, window);
  const now = [...stopsNow, ...latches.now];
  const trades = tradesOf(r, night);
  const auto = autoOf(r.standing, r.atMs);
  return {
    night,
    armRecordInControl: armingOf(r, night, window),
    armTakenUp: { fact: "not_visible", day: null },
    whyNotArmed: null,
    stops,
    latches: latches.night,
    ...(latches.late.length > 0 ? { latchesLate: latches.late } : {}),
    ...(now.length > 0 ? { now } : {}),
    engineLimitSeen: engineLimitSeenOf(r, night, window, trades),
    trades,
    account: accountOf(r, window),
    unaccounted: unaccountedOf(r),
    books: { state: "not_visible" },
    botFinished: { fact: "not_visible", day: null },
    pageKnownLost: pageLostOf(r),
    oneContractTest: "not_visible",
    backupDay: null,
    auto: auto.state,
    autoSaid: auto.said,
  };
}

/** The reads of one draw. A read that fails is kept as it failed: the page says so in its place and still draws. */
export async function readMorning(): Promise<MorningReads> {
  const startedAt = stampNow();
  const [control, audit, health, trades, calendarAhead, calendarBack, standing] = await Promise.all([
    readControlState(),
    readAudit(AUDIT_ROWS),
    readHealth(),
    readTrades(TRADES_DAYS_BACK),
    readCalendarAhead(),
    readCalendar(nyDayBefore(startedAt, CALENDAR_BACK_DAYS), nyDayBefore(startedAt, 1)),
    readStanding(),
  ]);
  const engines = control.ok ? Object.keys(control.data.kill.engines).sort() : [...KNOWN_ENGINES];
  const answers = await Promise.all(engines.map((e) => readSnapshot(e)));
  // "As at" is when the reads were done, as the desk's own loader takes it: the ages are judged against this moment.
  return { atMs: Date.now(), control, audit, engines, snapshots: Object.fromEntries(engines.map((e, i) => [e, answers[i]!])), health, trades, calendarAhead, calendarBack, standing };
}
