import { armProblems, browserOffline, CONTROL_CALL_HEADERS, CONTROL_CALL_TIMEOUT_MS, notSentOffline, unknownOutcome, UNREACHED_HEADLINE, type Outcome } from "./control-form";
import type { Env } from "./env";
import { nyStamp } from "./ny";

// The switch: the owner's standing yes for automatic arming. What the api says of it (`auto` of `GET /control/state`),
// the words the page says it in, and the two calls that give it and withdraw it.
//
// Nothing here guesses. A missing object, a word that is not one of the four states, an answer that disagrees with
// itself or a read that failed is "not known". Not known is neither on nor off: nothing but the api's own explicit
// `on` is ever drawn as on, and nothing but its word that no yes stands is ever said to be off. This file imports nothing that only the server has, so the browser's part can use it.

export const GRANT = "standing_grant";
export const REVOKE = "standing_revoke";
export type StandingAction = typeof GRANT | typeof REVOKE;

export type SwitchState = "on" | "off" | "suspended" | "not_known";
/**
 * Why the state is not known: the api says the order service has not reported (`no_report`), the answer carries no
 * state or a word that is not one, or says off without saying whether a yes is in force (`not_said`), it says on
 * without saying granted, or off and granted (`disagrees`), it says off while the kill files could not be read
 * (`kill_unread`), or it could not be read at all (`read_failed`).
 */
export type NotKnownWhy = "no_report" | "not_said" | "disagrees" | "kill_unread" | "read_failed";

/** The limits a standing yes was given for: the six figures of an arming, with no time and no account. */
export interface StandingFigures {
  budgets: { engine: string; usd: number }[];
  per_trade_max_loss_usd: number;
  per_day_max_loss_usd: number;
  per_week_max_loss_usd: number;
  max_positions: number;
  max_gross_usd: number;
}

/** What ended the last standing yes. A part that was not reported is null; a reason that is no code is "". */
export interface StandingEnd {
  action: string | null;
  reason: string | null;
  ts: string | null;
}

export interface StandingView {
  state: SwitchState;
  why: NotKnownWhy | null;
  /** The order service's own code for a suspension, when it is one a page may print. */
  reasonCode: string | null;
  since: string | null;
  reportedAt: string | null;
  /** Whether a standing yes is in force, as the api says it; null when it does not say, or could not know. */
  granted: boolean | null;
  grantedAt: string | null;
  figures: StandingFigures | null;
  /** True or false only as the api said it of this yes; null for anything else. */
  figuresMatch: boolean | null;
  /** The server has not checked these figures yet: the api says so (`figures_match` is null, not missing), or its last
   * check is from before this yes was given. */
  notChecked: boolean;
  /** The server's last check is from before this yes was given: what it found was of other limits. */
  checkedBefore: boolean;
  checkedAt: string | null;
  /** Null when the api does not say that anything ended a yes. */
  endedBy: StandingEnd | null;
}

/** What the page's read of the control state came to. A failed read still has a view: not known. */
export type StandingRead = { ok: true; view: StandingView; asOf: string | null } | { ok: false; reason: string; view: StandingView };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isUsd = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
/** A code a page may print: capitals, digits and underscores, starting with a letter. A run of digits is not one. */
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const isCode = (v: unknown): v is string => isStr(v) && CODE.test(v);
/** An action of the audit log, as the api spells one: small letters and underscores. */
const ACTION = /^[a-z][a-z_]{1,39}$/;
const ENGINE = /^[a-z][a-z0-9_]{1,23}$/;
/** An instant with its offset. `Date.parse` alone is lenient, and a day with no time is not an instant. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const isInstant = (v: unknown): v is string => isStr(v) && INSTANT.test(v) && Number.isFinite(Date.parse(v));
const STATES: readonly string[] = ["on", "off", "suspended", "not_known"];

const NOTHING = { reasonCode: null, since: null, reportedAt: null, granted: null, grantedAt: null, figures: null, figuresMatch: null, notChecked: false, checkedBefore: false, checkedAt: null, endedBy: null } as const;

/** The view of a read that failed: not known, and nothing else is known either. */
export const READ_FAILED: StandingView = { state: "not_known", why: "read_failed", ...NOTHING };

/** The figures, only when every one of them is there and fits: a list of limits is never drawn in part. */
function figuresOf(v: unknown): StandingFigures | null {
  if (!isObj(v) || !Array.isArray(v.budgets)) return null;
  const budgets: StandingFigures["budgets"] = [];
  for (const b of v.budgets) {
    if (!isObj(b) || !isStr(b.engine) || !ENGINE.test(b.engine) || !isUsd(b.usd)) return null;
    budgets.push({ engine: b.engine, usd: b.usd });
  }
  if (!isUsd(v.per_trade_max_loss_usd) || !isUsd(v.per_day_max_loss_usd) || !isUsd(v.per_week_max_loss_usd) || !isUsd(v.max_gross_usd)) return null;
  if (typeof v.max_positions !== "number" || !Number.isInteger(v.max_positions) || v.max_positions < 0) return null;
  return { budgets, per_trade_max_loss_usd: v.per_trade_max_loss_usd, per_day_max_loss_usd: v.per_day_max_loss_usd, per_week_max_loss_usd: v.per_week_max_loss_usd, max_positions: v.max_positions, max_gross_usd: v.max_gross_usd };
}

function endOf(v: unknown): StandingEnd | null {
  if (!isObj(v)) return null;
  const reason = v.reason === null || v.reason === undefined ? null : isCode(v.reason) ? v.reason : "";
  return { action: isStr(v.action) && ACTION.test(v.action) ? v.action : null, reason, ts: isInstant(v.ts) ? v.ts : null };
}

/** Whether the same answer shows every kill file as read: the root's and each engine's. One that is missing is not shown. */
function killFilesRead(kill: unknown): boolean {
  const read = (f: unknown): boolean => isObj(f) && f.unreadable === false;
  return isObj(kill) && read(kill.root) && isObj(kill.engines) && Object.values(kill.engines).every(read);
}

/**
 * The standing yes as the body of `GET /control/state` says it. It never throws and never fails: what the answer
 * does not say, or says in a way that does not fit, is not known.
 */
export function standingView(body: unknown): StandingView {
  const auto = isObj(body) && isObj(body.auto) ? body.auto : null;
  if (auto === null) return { state: "not_known", why: "not_said", ...NOTHING };
  const sw = isObj(auto.switch) ? auto.switch : null;
  const endedBy = sw !== null ? endOf(sw.ended_by) : null;
  // The api takes a yes for not standing while it cannot read the kill folder. No row ends it then, so nothing is named
  // as its end, and it stands again once the folder is read: that "no" is one the api could not know. A row is for good.
  const unread = auto.granted === false && (endedBy === null || endedBy.action === null) && !killFilesRead((body as Obj).kill);
  const granted = typeof auto.granted === "boolean" && !unread ? auto.granted : null;
  const said = sw !== null && isStr(sw.state) && STATES.includes(sw.state) ? (sw.state as SwitchState) : null;
  // "On" is a standing yes in force with the order service reporting. An answer that says on and does not say the
  // yes is in force disagrees with itself: not known, never on. So does one that says off with the yes in force: it is
  // not to be trusted as off either. The api always says whether a yes is in force: off without that word is not said.
  const disagrees = (said === "on" && granted !== true) || (said === "off" && granted === true);
  const unsaid = said === null || (said === "off" && granted === null);
  const state: SwitchState = unsaid || disagrees ? "not_known" : said;
  const why: NotKnownWhy | null = state !== "not_known" ? null : said === "off" && unread ? "kill_unread" : unsaid ? "not_said" : disagrees ? "disagrees" : "no_report";
  const grantedAt = isInstant(auto.granted_at) ? auto.granted_at : null;
  const checkedAt = isInstant(auto.figures_checked_at) ? auto.figures_checked_at : null;
  const dated = grantedAt !== null && checkedAt !== null;
  const checkedBefore = dated && Date.parse(checkedAt) < Date.parse(grantedAt);
  return {
    state,
    why,
    reasonCode: sw !== null && isCode(sw.reason_code) ? sw.reason_code : null,
    since: sw !== null && isInstant(sw.since) ? sw.since : null,
    reportedAt: sw !== null && isInstant(sw.reported_at) ? sw.reported_at : null,
    granted,
    grantedAt,
    figures: figuresOf(auto.grant_figures),
    // A match counts only with both times there to say that the check is of this yes.
    figuresMatch: checkedBefore ? null : auto.figures_match === true && dated ? true : auto.figures_match === false ? false : null,
    notChecked: auto.figures_match === null || (checkedBefore && typeof auto.figures_match === "boolean"),
    checkedBefore,
    checkedAt,
    endedBy,
  };
}

// ---- words ---------------------------------------------------------------------------------------------------------

/**
 * Why the order service suspended automatic arming, in plain words that follow "because". One table: the control
 * contract's disarm reasons, the standing latches by their kind, a kill and a restart. A code that is not here is said
 * by its name (`reasonWords`), never as one of these.
 */
export const REASON_WORDS: Readonly<Record<string, string>> = {
  OWNER: "the owner disarmed the desk",
  LATCH: "a safety latch stopped trading",
  JOURNAL_FAILURE: "the order service could not write its journal",
  RECONCILE_MISMATCH: "the broker and the order service's records did not agree",
  CLOCK_SKEW: "the order service's clock was off",
  ENTITLEMENT_LOST: "the market data permission was lost",
  CONTRACT_MISMATCH: "the services did not agree on their contract version",
  KILL: "a kill was set",
  AUTO_RESTART: "the order service restarted while an automatic arming was in force",
  AUTO_NIGHT_UNREADABLE: "the order service could not read its own record of the night",
  LATCH_ENGINE_SILENT: "the trading engine went silent",
  LATCH_EXIT_NOT_FLAT: "an exit did not leave the account flat in time",
  LATCH_SELL_REFUSED: "the broker refused a sell three times",
  LATCH_HELD_PAST_CLOSE: "a position was held past the close",
  LATCH_BLIND_EXITS: "two blind exits happened in one day",
  LATCH_DAY: "the day's loss limit was reached",
  LATCH_WEEK: "the week's loss limit was reached",
  LATCH_UNPROTECTED: "a position had no stop at the broker",
  LATCH_STOP_SLIPPAGE: "a stop filled too far from its price",
  LATCH_UNREADABLE: "a latch file could not be read",
};

const known = (table: Readonly<Record<string, string>>, code: string): string | null => (Object.hasOwn(table, code) ? table[code]! : null);
const notListed = (code: string): string => `code ${code}: not in the list yet`;

/** A reason code in plain words. One that is not in the table is named, and text that is not a code is never printed. */
export function reasonWords(code: string | null): string {
  if (code === null) return "no reason was reported";
  if (!isCode(code)) return "the reason code could not be read";
  return known(REASON_WORDS, code) ?? notListed(code);
}

/** What ended a standing yes, in plain words that follow "because". */
const END_WORDS: Readonly<Record<string, string>> = {
  disarm: "trading was disarmed",
  kill: "a kill was set",
  kill_clear: "a kill was cleared",
};

function endWords(e: StandingEnd): string {
  const listed = e.action === null ? null : known(END_WORDS, e.action);
  const what = listed ?? (e.action === null ? "of an action that could not be read" : `of the action ${e.action}, which is not in the list yet`);
  if (e.reason === null) return `${what} (no reason was reported)`;
  if (e.reason === "") return `${what} (the reason could not be read)`;
  if (e.reason === "OWNER") return `${what} by the owner`;
  const why = known(REASON_WORDS, e.reason);
  if (why === what) return what;
  // The reason of a kill is the code its sender typed: one that is not in the table is not a gap in it.
  if (why === null && (e.action === "kill" || e.action === "kill_clear")) return `${what}, with the reason code ${e.reason}`;
  return `${what}: ${reasonWords(e.reason)}`;
}

const sydneyFmt = new Intl.DateTimeFormat("en-US", { timeZone: "Australia/Sydney", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** An instant in Sydney, the owner's time, and in New York, the desk's; null when it is not an instant that can be read. */
export function bothTimes(iso: string | null): string | null {
  if (!isInstant(iso)) return null;
  return `${sydneyFmt.format(new Date(Date.parse(iso)))} Sydney (${nyStamp(iso)})`;
}

export type SwitchTone = "good" | "warn" | "bad" | "neutral";
/** How old the answer behind the state is: current, past its limit, or of an age that cannot be told. */
export type AnswerAge = "current" | "late" | "unknown";

export interface SwitchHead {
  /** The word on the badge. */
  word: string;
  tone: SwitchTone;
  /** Drawn with the question-mark icon: not a state, but that the state is not known. */
  unknown: boolean;
  sentence: string;
}

const NO_TIME = "a time that was not reported";
const NOT_KNOWN_WORDS: Record<NotKnownWhy, string> = {
  no_report: "the order service has not reported",
  not_said: "the api's answer does not say",
  disagrees: "the api's answer disagrees with itself",
  kill_unread: "the kill files could not be read, so a yes you gave may still stand",
  read_failed: "the state could not be read",
};

/**
 * What an answer comes to: the one reading of it, which both this page and the morning page take their words from.
 * `limits_differ`: a yes is in force for other limits than the server holds, so nothing arms under it. `unreported`: a
 * yes is in force and the order service has not reported. `unanswered`: a yes is in force and the order service's last
 * report is not later than it, so what that report said (on, or suspended) is no answer to this yes.
 * `still_suspended`: a report from the first minutes after the yes still says suspended, and nothing in it shows a
 * new fault. `late`: what the answer said may no longer hold.
 */
export type Arming = "on" | "limits_differ" | "off" | "suspended" | "unreported" | "unanswered" | "still_suspended" | "not_known" | "late";
/** What an answer says, whatever its age. */
export type ArmingSaid = Exclude<Arming, "late">;

/**
 * How long after a yes a report that still says suspended is not the last word on it. The order service looks for a
 * new yes every half minute and reports every minute, so a good yes can take a moment to show; one that still says
 * suspended after this long has not been lifted by this yes.
 */
export const YES_COUNTED_WITHIN_S = 240;

/**
 * How long after the yes the order service's last report came in, in milliseconds: both are the api's own clock. Null
 * when no report is known to be later than the yes: there is none, it is of the same instant or older, or one of the two
 * times is missing or cannot be read.
 */
function reportedAfterYesMs(v: StandingView): number | null {
  if (v.grantedAt === null || v.reportedAt === null) return null;
  const ms = Date.parse(v.reportedAt) - Date.parse(v.grantedAt);
  return ms > 0 ? ms : null;
}

/**
 * How long after the yes a suspension must be dated to be taken for a new stop. The order service dates a stop at or
 * after the newest yes it has read, and moves the date of an older stop up to that yes, so a date at the yes or just
 * after it does not tell the two apart. The api refuses a report timed more than a minute ahead of its own clock, so
 * a date more than that after the yes is taken for a stop that came after it. The date itself is the order service's
 * and is not checked by anyone.
 */
export const NEW_STOP_AFTER_S = 60;

/**
 * Whether a suspension reported in the first minutes after a yes is one that this yes cannot be waited out on: a latch
 * (its cause is a fault of the desk, whenever it began), a marker that cannot be read (no yes removes it), or a stop
 * dated more than `NEW_STOP_AFTER_S` after the yes. A date that is missing or cannot be read is taken for that too.
 * `readOf` asks this only of an answer whose yes has a time it could read.
 */
function newFault(v: StandingView): boolean {
  if (v.reasonCode !== null && (v.reasonCode.startsWith("LATCH") || v.reasonCode === "AUTO_MARK_UNREADABLE")) return true;
  if (v.since === null || v.grantedAt === null) return true;
  return Date.parse(v.since) - Date.parse(v.grantedAt) > NEW_STOP_AFTER_S * 1000;
}

export function readOf(v: StandingView): ArmingSaid {
  if (v.state === "off") return "off";
  const unreported = v.why === "no_report" && v.granted === true;
  if (v.state === "not_known" && !unreported) return "not_known";
  // On and suspended are the order service's word. A report that came in before the yes cannot be its word of this yes.
  // One that came in after it is taken for that, and proves less: it arrived after the yes, not that the order service
  // had read the yes when it sent it. The report does not carry the yes it has read.
  // The api says suspended only of a yes in force: an answer that does not is no yes to wait for.
  const after = reportedAfterYesMs(v);
  if (v.state === "suspended") {
    if (v.granted !== true) return "suspended";
    if (after === null) return "unanswered";
    return after <= YES_COUNTED_WITHIN_S * 1000 && !newFault(v) ? "still_suspended" : "suspended";
  }
  if (v.figuresMatch === false) return "limits_differ";
  if (unreported) return "unreported";
  // On by a report that arrived after the yes: one sent before the order service read this yes passes here too.
  return after === null ? "unanswered" : "on";
}
export function armingOf(v: StandingView, age: AnswerAge): Arming {
  const read = readOf(v);
  return age === "current" || read === "not_known" ? read : "late";
}

/**
 * Said before every request for a new yes whose reason is not known here: a yes given over a fault that is still there
 * would arm into it. Where the fault itself is known, the words say "until the cause is fixed" outright.
 */
export const CAUSE_FIRST_WORDS = "If a fault stopped the desk, its cause must be fixed first.";
const LOOK_AGAIN = "Look again in a few minutes.";
export const LIMITS_DIFFER_WORDS = `Your yes was given for other limits than the server holds now, so it does not count as it stands. ${CAUSE_FIRST_WORDS} Then give it again. Until then do not count on it being off.`;

/**
 * The state as the owner reads it: a word, a tone and one sentence. Green is for one case only: on, with figures the
 * api says match the server, from an answer that is current. An old answer keeps its word and says it is late.
 */
export function switchHead(v: StandingView, age: AnswerAge): SwitchHead {
  const read = readOf(v);
  if (read === "not_known" || read === "unreported") {
    // The api refuses nothing for a missing report: with a yes in force the desk may arm itself all the same.
    const sentence =
      read === "unreported"
        ? "Not known: your yes stands, but the order service has not reported. The desk may still arm itself. To be sure it does not, switch it off here."
        : `Not known: ${NOT_KNOWN_WORDS[v.why ?? "not_said"]}. Do not count on it being off.`;
    return { word: "Not known", tone: "warn", unknown: true, sentence };
  }
  const aged = (word: string, tone: SwitchTone, unknown = false): Pick<SwitchHead, "word" | "tone" | "unknown"> =>
    age === "current" ? { word, tone, unknown } : age === "late" ? { word: `${word}, but late`, tone: tone === "bad" ? "bad" : "warn", unknown } : { word: `${word}, age unknown`, tone: tone === "bad" ? "bad" : "warn", unknown: true };
  // What an old answer says is said as that, in one place for every state.
  const told = (sentence: string): string => (age === "current" ? sentence : `${age === "late" ? "When last read" : "By an answer of no known age"}: ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`);
  if (read === "off") {
    // Only his own word needs no cause fixed: any other end, one that cannot be read too, may be a fault.
    const until = v.endedBy?.reason === "OWNER" ? "you switch it on again" : "the cause is fixed and you switch it on again";
    const sentence = v.endedBy === null ? "Automatic arming is off." : `Off since ${bothTimes(v.endedBy.ts) ?? NO_TIME} because ${endWords(v.endedBy)}. It stays off until ${until}.`;
    return { ...aged("Off", "neutral"), sentence: told(sentence) };
  }
  const since = `since ${bothTimes(v.since) ?? NO_TIME} because ${reasonWords(v.reasonCode)}.`;
  if (read === "unanswered") {
    // The yes stands, so the desk may arm under it: this is neither on nor off, and nothing is asked of him but to look again.
    const last = v.state === "suspended" ? `Its last one said suspended ${since}` : "Whether automatic arming is on is not known.";
    return { ...aged("Yes in, not answered yet", "warn", true), sentence: told(`Your yes is in, but the order service has not answered it yet: it has sent no report since. ${last} ${LOOK_AGAIN} Do not count on it being off.`) };
  }
  if (read === "still_suspended") {
    // Which of the three it is cannot be told from the answer: the time a suspension is dated at is moved up to the
    // newest yes the order service has read, whether that yes counts or not. So nothing is said to be dropped.
    const why = "it may not have counted the yes yet, the yes may have come too soon after the stop, or something new has suspended it since";
    return { ...aged("Still suspended", "warn"), sentence: told(`Suspended ${since} The order service has reported since your yes and still says so: ${why}. ${LOOK_AGAIN} If it still says suspended 4 minutes after your yes, look at the cause: once it is fixed, give the yes again. Meanwhile do not count on it being off.`) };
  }
  if (read === "suspended") return { ...aged("Suspended", "bad"), sentence: told(`Suspended ${since} It stays suspended until the cause is fixed and you switch it on again.`) };
  if (read === "limits_differ") return { ...aged("Limits differ", "warn"), sentence: told(LIMITS_DIFFER_WORDS) };
  const sentence = "Automatic arming is on.";
  if (age !== "current") return { ...aged("On", "warn"), sentence: told(sentence) };
  if (v.figuresMatch === true) return { word: "On", tone: "good", unknown: false, sentence };
  return { word: "On, limits not checked", tone: "warn", unknown: true, sentence };
}

/** "Matches the server": yes, no, not checked yet or not known, and for no what that means in words. */
export function matchWords(v: StandingView): { word: "yes" | "no" | "not checked yet" | "not known"; tone: SwitchTone; detail: string | null } {
  if (v.figuresMatch === true) return { word: "yes", tone: "good", detail: null };
  if (v.figuresMatch === false) return { word: "no", tone: "bad", detail: `Your yes was given for other limits than the server holds now. ${CAUSE_FIRST_WORDS} Then it must be given again.` };
  if (v.notChecked) return { word: "not checked yet", tone: "warn", detail: v.checkedBefore ? "The server's last check was before you gave this yes." : null };
  return { word: "not known", tone: "warn", detail: "The api does not say whether these limits are the ones the server holds now." };
}

// ---- giving and withdrawing ------------------------------------------------------------------------------------------

/** What the form to give the yes holds, as typed. Every field starts empty: no account, no figure and no code is a default. */
export interface GrantForm {
  account: string;
  budgets: Record<string, string>;
  trade: string;
  day: string;
  week: string;
  positions: string;
  gross: string;
  code: string;
}
export const EMPTY_GRANT: GrantForm = { account: "", budgets: {}, trade: "", day: "", week: "", positions: "", gross: "", code: "" };

/** Dollars as the review draws them: digits, and cents at most. A finer figure would be shown rounded and sent as typed. */
const USD_TYPED = /^[0-9]{1,9}(\.[0-9]{1,2})?$/;
const COUNT_TYPED = /^[0-9]{1,3}$/;
const typed = (s: string | undefined, as: RegExp): number => (as.test((s ?? "").trim()) ? Number(s) : Number.NaN);

/** The six figures as numbers, NaN for a field left empty or not typed plainly; a budget only for an engine given one. */
export function grantFigures(form: GrantForm, engines: readonly string[]): StandingFigures {
  return {
    budgets: engines.filter((e) => (form.budgets[e] ?? "").trim() !== "").map((e) => ({ engine: e, usd: typed(form.budgets[e], USD_TYPED) })),
    per_trade_max_loss_usd: typed(form.trade, USD_TYPED),
    per_day_max_loss_usd: typed(form.day, USD_TYPED),
    per_week_max_loss_usd: typed(form.week, USD_TYPED),
    max_positions: typed(form.positions, COUNT_TYPED),
    max_gross_usd: typed(form.gross, USD_TYPED),
  };
}

/**
 * Why the form may not go on to its review, in words; none when it may. The rules are the arm form's own
 * (`armProblems`), so a figure the api would refuse is said before a code is typed. A standing yes has no length:
 * the hour passed here only satisfies that rule.
 */
export function grantProblems(figures: StandingFigures, account: string): string[] {
  const problems = armProblems({ ...figures, account, hours: 1 });
  const dollars = [...figures.budgets.map((b) => b.usd), figures.per_trade_max_loss_usd, figures.per_day_max_loss_usd, figures.per_week_max_loss_usd, figures.max_gross_usd];
  return dollars.some(Number.isNaN) ? [...problems, "Type each dollar figure as digits only, with at most two decimals, such as 4.99."] : problems;
}

/** The body of a grant: the account, the environment the dialog showed, and the six figures. Never the code. */
export function grantBody(account: string, env: Env, figures: StandingFigures): Record<string, unknown> {
  return { account_ref: account, env, ...figures };
}

/** The headers of a grant: the one-time code rides in its own header and nowhere else. */
export function grantHeaders(code: string): Record<string, string> {
  return { ...CONTROL_CALL_HEADERS, "x-qd-step-up": code.trim() };
}

/**
 * The accounts a withdrawal may name: the ones the control state lists now, or listed when this browser last read it
 * (`before`). Never one that only a snapshot names: the api refuses an account it does not serve, and a withdrawal
 * that names none ends every yes.
 */
export function withdrawNames(listed: readonly string[], before: readonly string[]): readonly string[] {
  return listed.length > 0 ? listed : before;
}

/**
 * The body of a withdrawal. The one account known is named; among several, only the one the owner picked (`named`).
 * Otherwise it names none, and the api then ends every standing yes.
 */
export function revokeBody(accounts: readonly string[], named = ""): Record<string, unknown> {
  if (accounts.length === 1) return { account_ref: accounts[0] };
  return accounts.includes(named) ? { account_ref: named } : {};
}

/** The headers of a withdrawal: no code. */
export function revokeHeaders(): Record<string, string> {
  return { ...CONTROL_CALL_HEADERS };
}

/** The form after an attempt, sent or not: the one-time code and the account are not kept for the next one. */
export function afterAttempt(form: GrantForm): GrantForm {
  return { ...form, code: "", account: "" };
}

// ---- the api's answer ------------------------------------------------------------------------------------------------

/** Why the api (or the console's own route) refused, in plain words. A code that is not here is named. */
const REFUSAL_WORDS: Readonly<Record<string, string>> = {
  STEP_UP_MISSING: "no one-time code was sent",
  STEP_UP_INVALID: "the one-time code was not right",
  STEP_UP_REUSED: "that one-time code was used before; wait for the next one",
  STEP_UP_REFUSED: "the api did not take the one-time code",
  GRANT_REFUSED: "the api refused the standing yes",
  AUTO_NOT_PAPER: "the api's account is not a PAPER account",
  AUTO_ENV_NOT_ALLOWED: "the api's account is not a PAPER account",
  ENV_MISMATCH: "the environment this page showed is not the api's own",
  KILL_IN_FORCE: "a kill is on, or the kill files could not be read; the cause must be fixed and the kill cleared first",
  STOP_SINCE_REQUEST: "a stop, a withdrawal or a change of the kill files came in while this was on its way, or those files could not be read, so no yes was given; if a fault stopped the desk, its cause must be fixed first",
  ARM_ZERO_LIMIT: "a limit was zero or under US$1",
  UNKNOWN_ACCOUNT_REF: "the api does not know this account",
  STEP_UP_LOCKED: "too many wrong one-time codes; the api takes none for a while",
  UNKNOWN_ENGINE: "the api does not know an engine that was given a budget",
  DUPLICATE_ENGINE: "an engine was given two budgets",
  BUDGET_ABOVE_CEILING: "an engine's budget is above the api's ceiling",
  TOTAL_BUDGET_ABOVE_CEILING: "the budgets together are above the api's ceiling",
  PER_TRADE_LOSS_ABOVE_CEILING: "the limit for one trade is above the api's ceiling",
  PER_DAY_LOSS_ABOVE_CEILING: "the limit for a day is above the api's ceiling",
  PER_WEEK_LOSS_ABOVE_CEILING: "the limit for a week is above the api's ceiling",
  GROSS_ABOVE_CEILING: "the gross limit is above the api's ceiling",
  POSITIONS_ABOVE_CEILING: "the most positions is above the api's ceiling",
  INVALID: "the api could not read the request",
  NOT_FOUND: "the api does not have this control yet",
  HTTP_404: "the api does not have this control yet",
  NO_ACCESS_TOKEN: "you are not signed in to the console",
  BAD_ORIGIN: "the request did not come from the console's own page",
  NOT_CONFIGURED: "the console is not configured to reach the api",
  MACHINE_KEY_REFUSED: "the api takes this from the signed-in owner only",
  AUDIT_UNAVAILABLE: "the api could not write its audit log",
  ARM_TOO_LONG: "a full trading day is longer than the api lets one arming last, so no night could arm under it",
  ARM_INVALID: "these limits do not make an arming the api can take",
  STEP_UP_UNAVAILABLE: "the api could not check one-time codes",
  ACCESS_JWKS_UNAVAILABLE: "the api could not check who is signed in",
  UNAUTHORIZED: "the api did not take your sign-in; sign in to the console again",
  NOT_OWNER: "the api takes this from the owner only",
  TOO_LARGE: "the request was too large",
  BAD_REQUEST: "the request did not come from the console's own page",
  BAD_CONTENT_TYPE: "the request was not in the form the console takes",
  INTERNAL: "something broke in the api",
};

const refusalWords = (codes: readonly string[]): string => codes.map((c) => { const w = known(REFUSAL_WORDS, c); return w === null ? notListed(c) : `${w} (${c})`; }).join("; ");

const READ_AGAIN = "The state on this page is read again now: it says what is so.";
const ACCEPTED = "Accepted and audited";
const ACCEPTED_UNAUDITED = "Accepted, not audited";
const TOOK_EFFECT = "Took effect, not audited";
/** A withdrawal ends later nights only. The answer to it does not say whether the desk is armed, so this holds either way. */
const LATER_NIGHTS = "It ends later nights only: if the desk is armed now, it can still trade tonight, until that arming ends. Stop, or Disarm on the Live page, ends tonight. ";
const CHECK = "Read the state on this page and the audit log on the Operations page before sending it again.";

/**
 * What the api answered to a grant or a withdrawal, worded by what can be known from it, as every control's answer is
 * (lib/control-form.ts `describeOutcome`): accepted only with the api's own record, refused only for a 4xx, and
 * anything else as not confirmed or not known. Only codes are taken from the answer, so no other text of it is shown.
 */
export function standingOutcome(action: StandingAction, status: number, body: unknown): Outcome {
  const b = isObj(body) ? body : {};
  const listed = Array.isArray(b.codes) ? b.codes.filter(isCode) : [];
  const codes = listed.length > 0 ? listed : [isCode(b.error) ? b.error : `HTTP_${status}`];
  const has = (code: string) => codes.includes(code);
  if (status >= 200 && status < 300) {
    if (!isObj(b.record)) return { tone: "warn", headline: "Outcome unknown", detail: `The answer (HTTP ${status}) was not the api's own, so it says nothing about the call, which may have taken effect. ${CHECK}` };
    const seq = isObj(b.audit) && typeof b.audit.seq === "number" && Number.isFinite(b.audit.seq) ? b.audit.seq : null;
    const what = action === GRANT ? "your standing yes" : "the withdrawal";
    const none = action === REVOKE && b.was_granted === false ? "No standing yes was in force. " : "";
    const later = action === REVOKE ? LATER_NIGHTS : "";
    return seq !== null
      ? { tone: "good", headline: ACCEPTED, detail: `The api took ${what} and recorded it in the audit log as entry ${seq}. ${none}${later}${READ_AGAIN}` }
      : { tone: "warn", headline: ACCEPTED_UNAUDITED, detail: `The api took ${what} and returned no audit entry. Check the audit log on the Operations page. ${none}${later}${READ_AGAIN}` };
  }
  if (has("EFFECT_APPLIED")) return { tone: "warn", headline: TOOK_EFFECT, detail: `The change was made, but the audit row was not written. ${action === REVOKE ? LATER_NIGHTS : ""}${READ_AGAIN}` };
  if (has("API_NO_ANSWER")) return { tone: "bad", headline: "Not confirmed", detail: `No answer from the api in time. The call was handed to it and may have taken effect. ${CHECK}` };
  if (status === 502) return { tone: "bad", headline: "Not confirmed", detail: `The api could not be reached. The call may or may not have taken effect. ${CHECK}` };
  if (status >= 400 && status < 500) {
    // The umbrella words ("refused") say nothing beside a code that says why.
    const why = codes.length > 1 ? codes.filter((c) => c !== "GRANT_REFUSED" && c !== "STEP_UP_REFUSED") : codes;
    return { tone: "bad", headline: "Refused", detail: `Nothing changed. Why: ${refusalWords(why.length > 0 ? why : codes)}.` };
  }
  const said = codes.filter((c) => !c.startsWith("HTTP_"));
  return { tone: "warn", headline: "Outcome unknown", detail: `The call ended in an error and may have taken effect. ${said.length > 0 ? `Why: ${refusalWords(said)}. ` : ""}${CHECK}` };
}

/**
 * Said beside the answer to a yes the api took. The api's yes is not the order service's: until that has reported
 * since the yes, automatic arming is not known to be on, and a yes given too soon after a stop does not count at all.
 * The answer stays on the page while the state beside it is read anew, so the words hold whatever the state says later.
 */
export const NOT_ON_YET_WORDS = "This alone does not switch it on: the order service has to answer your yes first. It is on only when the state on this page says so: look again in a few minutes.";

/** Those words for the answer to a grant that the api took, audited or not; null for any other answer and for a withdrawal. */
export function notOnYetWords(action: StandingAction, outcome: Outcome | null): string | null {
  const taken: readonly string[] = [ACCEPTED, ACCEPTED_UNAUDITED, TOOK_EFFECT];
  return action === GRANT && outcome !== null && taken.includes(outcome.headline) ? NOT_ON_YET_WORDS : null;
}

/**
 * Sends a grant or a withdrawal to the console's own control route (`/api/control/<action>`, which forwards a fixed
 * list of actions) and says what came back, always. It writes no log, puts nothing in the address and keeps nothing:
 * the code is in `headers` only. It never throws and never waits without end. A withdrawal is not cancelled by a
 * reload or a closed tab while it is out.
 */
export async function postStanding(action: StandingAction, headers: Record<string, string>, body: Record<string, unknown>, timeoutMs: number = CONTROL_CALL_TIMEOUT_MS): Promise<Outcome> {
  if (browserOffline()) return notSentOffline();
  const gaveUp = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<Outcome>((resolve) => {
    timer = setTimeout(() => {
      resolve(unknownOutcome(timeoutMs));
      gaveUp.abort();
    }, timeoutMs);
  });
  const call = (async (): Promise<Outcome> => {
    try {
      const res = await fetch(`/api/control/${action}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        credentials: "same-origin",
        // A redirect is not followed: whatever page it leads to is not the api's answer.
        redirect: "error",
        keepalive: action === REVOKE,
        signal: gaveUp.signal,
      });
      const parsed: unknown = await res.json().catch(() => null);
      return standingOutcome(action, res.status, parsed);
    } catch {
      return { tone: "bad", headline: UNREACHED_HEADLINE, detail: `The console could not be reached: no answer came back, and this browser cannot tell whether the call left it. It may not have been sent, or it may have reached the api and taken effect. ${CHECK}` };
    }
  })();
  try {
    return await Promise.race([call, wait]);
  } finally {
    clearTimeout(timer);
  }
}

// ---- calls on their way ----------------------------------------------------------------------------------------------

export interface StandingCall {
  /** Sent, and its answer is not in. */
  sending: boolean;
  /** The answer to the last one sent, once in. */
  outcome: Outcome | null;
  /** On a withdrawal: a grant was on its way when it was sent, and which of the two the api took second is not known. */
  crossed: boolean;
}
export type StandingCalls = Record<StandingAction, StandingCall>;

const IDLE: StandingCall = { sending: false, outcome: null, crossed: false };
export const NO_CALLS: StandingCalls = { [GRANT]: IDLE, [REVOKE]: IDLE };

/**
 * The calls after `action` is begun, or null when it may not be sent now. A withdrawal waits for nothing but itself:
 * it is sent while a grant is still on its way, and is then marked, since the api takes the two in an order that is
 * not known here. A grant waits for a withdrawal that is out: off is never overtaken by an on sent after it.
 */
export function beginStanding(calls: StandingCalls, action: StandingAction): StandingCalls | null {
  if (calls[action].sending) return null;
  if (action === GRANT && calls[REVOKE].sending) return null;
  return { ...calls, [action]: { sending: true, outcome: null, crossed: action === REVOKE && calls[GRANT].sending } };
}

/** The calls after the answer to `action` is in. An answer to a call that was not out changes nothing. */
export function endStanding(calls: StandingCalls, action: StandingAction, outcome: Outcome): StandingCalls {
  if (!calls[action].sending) return calls;
  return { ...calls, [action]: { ...calls[action], sending: false, outcome } };
}

/** What a withdrawal marked `crossed` says beside its answer. */
export const CROSSED_WORDS = "A grant was on its way when this withdrawal was sent. If the api took the grant second, the standing yes is on: read the state on this page, and withdraw again if it says on.";
