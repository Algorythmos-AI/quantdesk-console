/**
 * The account a control call names: the one the owner picked, while the control read still lists it. No account is
 * ever picked for the owner, not the first listed and not the only one. An empty string means none is picked (or the
 * picked one is no longer listed): the caller must not send.
 */
export function pickAccount(chosen: string, accounts: readonly string[]): string {
  return accounts.includes(chosen) ? chosen : "";
}

/**
 * When an arming of `hours` confirmed at `sentMs` ends, as the api wants it; "" when `hours` is not a number or is
 * outside what an arming may last (over 0, up to 24). It never throws: it is called while the bar draws.
 */
export function armExpiry(sentMs: number, hours: number): string {
  return Number.isFinite(hours) && hours > 0 && hours <= 24 ? new Date(sentMs + hours * 3_600_000).toISOString() : "";
}

/** What the arm form would send, as numbers (NaN for a field left empty or not a number); budgets only for engines given one. */
export interface ArmFigures {
  account: string;
  budgets: { engine: string; usd: number }[];
  per_trade_max_loss_usd: number;
  per_day_max_loss_usd: number;
  per_week_max_loss_usd: number;
  max_positions: number;
  max_gross_usd: number;
  hours: number;
}

/**
 * The least any dollar figure of an arming may be: the api refuses a listed budget, a loss limit or a gross limit under
 * it, and fewer than one position, as ARM_ZERO_LIMIT (quantdesk-api #28). A loss limit of 0 latches the day at once, and
 * a budget under US$1 arms an engine that cannot buy the smallest contract. It is a floor, never a default figure.
 */
export const MIN_ARM_USD = 1;

const ZERO_LIMIT = "the api refuses a zero or anything under US$1 (ARM_ZERO_LIMIT)";

/**
 * Why the arm form may not go on to its review (and so to the step-up code), in words; none when it may. A figure the
 * api would refuse is said here, before the owner types a code. An engine left empty is not sent, so not refused.
 * When it would end is a separate question, asked with the clock (lib/arm-end.ts).
 */
export function armProblems(b: ArmFigures): string[] {
  const out: string[] = [];
  if (!b.account) out.push("Pick an account.");
  if (b.budgets.length === 0 || b.budgets.some((x) => !Number.isFinite(x.usd) || x.usd < 0)) out.push("Give every engine you arm a budget in dollars.");
  else {
    for (const x of b.budgets) {
      if (x.usd < MIN_ARM_USD) out.push(`The budget for ${x.engine.replaceAll("_", " ")} must be at least US$1.00: ${ZERO_LIMIT}. Leave it empty to not arm that engine.`);
    }
  }
  for (const [k, v] of [["per trade", b.per_trade_max_loss_usd], ["per day", b.per_day_max_loss_usd], ["per week", b.per_week_max_loss_usd], ["gross", b.max_gross_usd]] as const) {
    if (!Number.isFinite(v) || v < 0) out.push(`Give the ${k} limit in dollars.`);
    else if (v < MIN_ARM_USD) out.push(`The ${k} limit must be at least US$1.00: ${ZERO_LIMIT}.`);
  }
  if (!Number.isInteger(b.max_positions) || b.max_positions < 0) out.push("Give the most positions as a whole number.");
  else if (b.max_positions < 1) out.push("The most positions must be at least 1: the api refuses an arming with none (ARM_ZERO_LIMIT).");
  if (!Number.isFinite(b.hours) || b.hours <= 0 || b.hours > 24) out.push("Give the arming length in hours (up to 24).");
  return out;
}

/** The wall clock at the moment a call is sent (an event handler's read, never a render's). */
export function sentNow(): number {
  return Date.now();
}

/** A delivery as the control bar's list holds it, as far as sending a close needs to know. */
export interface ListedDelivery {
  id: string;
  qty: number;
  closed: boolean;
}

/**
 * Why a control call may not be sent now, or null when it may. Asked when the confirm is drawn (it is then off, and
 * the dialog says why) and again at the moment of sending, against the lists as they are then.
 *
 * A kill and the clearing of a kill on every engine need no list and are never refused here; on one engine they are
 * sent only while the engines list still holds it. An arm or a disarm names an account the
 * owner picked from the list: with no list there is none to name, and with a list and no pick none is assumed. A
 * close picked from a row of the delivery list (`pickedId`) is sent only while that list is current and still holds
 * that delivery, long and open: a list read again without it means it was closed, or is gone. A close whose id the
 * owner typed is not held to the list.
 */
export function sendRefusal(p: {
  kind: string;
  account: string;
  /** How many accounts the control read lists. */
  listed: number;
  /** Where a kill or a clear applies: "root", or an engine. */
  scope?: string;
  /** The engines the dialog's list shows now. */
  engines?: readonly string[];
  pickedId?: string;
  deliveries: readonly ListedDelivery[] | null;
  listsLate: boolean;
}): "no_account" | "pick_account" | "gone_scope" | "late_row" | "gone_row" | null {
  // What is sent is what the dialog shows. An engine that is no longer in the list cannot be shown as picked, so it
  // is not sent; "root" needs no list and is always sent.
  if ((p.kind === "kill" || p.kind === "kill_clear") && p.scope !== undefined && p.scope !== "root" && !(p.engines ?? []).includes(p.scope)) return "gone_scope";
  // No list is not the same as no pick: the first waits for the read, the second for the owner.
  if ((p.kind === "arm" || p.kind === "disarm") && p.account === "") return p.listed === 0 ? "no_account" : "pick_account";
  if (p.kind === "close_delivery" && p.pickedId !== undefined) {
    if (p.listsLate) return "late_row";
    if (!(p.deliveries ?? []).some((d) => d.id === p.pickedId && !d.closed && d.qty > 0)) return "gone_row";
  }
  return null;
}

// What follows is shared by the control bar and by the last-resort error screen (app/global-error.tsx), which draws
// its own kill buttons with nothing from the page: one wording of the api's answer and one body for a kill.

/** The headers every control call of the console's own pages carries (lib/control.ts `checkOrigin`). */
export const CONTROL_CALL_HEADERS = { "content-type": "application/json", "x-qd-console": "1" } as const;

/** The body of a kill: the root file, or one engine's. */
export function killBody(scope: string, state: 1 | 2 | 3, reasonCode: string): Record<string, unknown> {
  return scope === "root" ? { scope: "root", state, reason_code: reasonCode } : { scope: "engine", engine: scope, state, reason_code: reasonCode };
}

/** What each kill state does, said the same wherever a kill is confirmed. */
export const KILL_EFFECT = {
  1: "No new entries. Exits are still managed.",
  2: "This cancels every working order. Positions stay and keep their stops.",
  3: "This cancels working orders and closes positions at collared limits.",
} as const;

export interface Outcome {
  tone: "good" | "warn" | "bad";
  headline: string;
  detail: string;
}

export const KILL_WORDS = { 1: "No entries", 2: "Cancel all working orders", 3: "Flatten everything" } as const;

/** The api's words for a clear that did not touch a kill the owner had not seen. */
const CLEAR_LOOK_AGAIN = new Set(["KILL_CHANGED", "STOP_SINCE_REQUEST", "KILL_NOT_NAMED"]);

export function describeOutcome(action: string, status: number, body: unknown): Outcome {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as { error?: string; codes?: string[]; record?: unknown; audit?: { seq?: number } | null };
  if (status >= 200 && status < 300) {
    // The api's success always carries the record it wrote. A success status without one (a proxy's page, an
    // interstitial, an empty body) is not the api's answer: nothing is known from it, and it is not said as done.
    if (typeof b.record !== "object" || b.record === null) {
      return {
        tone: "warn",
        headline: "Outcome unknown",
        detail: `The answer (HTTP ${status}) was not the api's own, so it says nothing about the call, which may have taken effect. Check the armed and kill line at the top of the page and the audit log on the Operations page before sending it again.`,
      };
    }
    const seq = b.audit?.seq;
    if (action === "close_delivery") {
      return seq !== undefined
        ? { tone: "good", headline: "Close asked and audited", detail: `Recorded in the audit log as entry ${seq}. Execution closes the delivered position on its next poll; watch the positions.` }
        : { tone: "warn", headline: "Close asked, not audited", detail: "The api did not return an audit entry. Check the audit log on the Operations page." };
    }
    if (action === "kill" || action === "kill_clear") {
      return seq !== undefined
        ? { tone: "good", headline: "Done and audited", detail: `Recorded in the audit log as entry ${seq}.` }
        : { tone: "warn", headline: "Took effect, not audited", detail: "The kill file was written, but the audit row could not be. The api spooled it locally and paged." };
    }
    const did = action === "arm" ? "Armed" : "Disarmed";
    return seq !== undefined
      ? { tone: "good", headline: `${did} and audited`, detail: `Recorded in the audit log as entry ${seq}.` }
      : { tone: "warn", headline: `${did}, not audited`, detail: "The api did not return an audit entry. Check the audit log on the Operations page." };
  }
  const codes = (b.codes?.length ? b.codes : [b.error ?? `HTTP_${status}`]).join(", ");
  // The api's own word that the effect was applied wins over the status it came with: the change is there, and what
  // failed is the record of it.
  if (b.codes?.includes("EFFECT_APPLIED") || b.error === "EFFECT_APPLIED") {
    const what = action === "kill" || action === "kill_clear" ? "The kill file was changed, but the audit row was not written" : "The change was made, but the audit row was not written";
    return { tone: "warn", headline: "Took effect, not audited", detail: `${what}. Check the armed and kill line at the top of the page. Codes: ${codes}.` };
  }
  // The console's route reached the api and waited its 15 s: the api has the call and said nothing.
  if (b.codes?.includes("API_NO_ANSWER") || b.error === "API_NO_ANSWER") {
    return { tone: "bad", headline: "Not confirmed", detail: "No answer from the api in time. The call was handed to it and may have taken effect: check the armed and kill line at the top of the page and the audit log on the Operations page." };
  }
  if (status === 502) return { tone: "bad", headline: "Not confirmed", detail: "The api could not be reached. The call may or may not have taken effect: check the audit log on the Operations page." };
  if (action === "kill_clear" && status >= 400 && status < 500 && b.codes?.some((c) => CLEAR_LOOK_AGAIN.has(c))) {
    if (b.codes.includes("KILL_NOT_NAMED")) return { tone: "bad", headline: "Not cleared", detail: `This page could not say which kill it showed. Nothing was cleared and no one-time code was used. Load the page anew. Codes: ${codes}.` };
    const why = b.codes.includes("KILL_CHANGED") && b.codes.includes("NO_KILL_IN_FORCE") ? "The kill this page showed is gone, and none is in force now. Nothing was cleared." : b.codes.includes("KILL_CHANGED") ? "Another kill is there than the one this page showed, so it was left in place." : "A stop came in while this was on its way, so nothing was cleared.";
    const there = /KILL_([123])_IN_FORCE/.exec(codes)?.[1];
    const used = b.codes.includes("STEP_UP_SPENT") ? "The one-time code was used: the next clear needs the next one." : "The one-time code was not used.";
    return { tone: "bad", headline: "Not cleared: look again", detail: `${why}${there ? ` In force now: kill ${there}.` : ""} Open "Clear kill…" again and read what is there. ${used} Codes: ${codes}.` };
  }
  // Only the api's own refusal (a 4xx) says that nothing changed. A server error, or an error page from the edge
  // (520 to 524), can come after the effect: that is not known from here, and is never worded as a refusal.
  if (status >= 400 && status < 500) {
    // The api writes an audit row for every arming or step-up it refuses once the owner is proven (control.py
    // `_refuse`: `arm_refused`, `step_up_failed`), ENV_MISMATCH included (D-032). It returns no entry number for it.
    const audited = b.error === "ARM_REFUSED" || b.error === "STEP_UP_REFUSED";
    const line = audited ? ` The api recorded the refusal in the audit log (${b.error === "ARM_REFUSED" ? "arm_refused" : "step_up_failed"}); it is on the Operations page.` : "";
    return { tone: "bad", headline: "Refused", detail: `Nothing changed. Codes: ${codes}.${line}` };
  }
  return {
    tone: "warn",
    headline: "Outcome unknown",
    detail: `The call ended in an error and may have taken effect. Check the armed and kill line at the top of the page and the audit log on the Operations page before sending it again. Codes: ${codes}.`,
  };
}


/**
 * How long the browser waits for the console's answer to a control call. The console's own route waits up to 15 s for
 * the api (app/api/control/[action]/route.ts), so an answer that exists arrives inside this.
 */
export const CONTROL_CALL_TIMEOUT_MS = 20_000;

/** No answer came in time. The call was sent, so it may have taken effect: this is never said as a refusal. */
export function unknownOutcome(timeoutMs: number): Outcome {
  return {
    tone: "warn",
    headline: "Outcome unknown",
    detail: `No answer came within ${Math.round(timeoutMs / 1000)} s. The call may have taken effect: check the audit log on the Operations page before sending it again.`,
  };
}

/**
 * True only when the browser says it has no network at all (`navigator.onLine === false`). That word is reliable when
 * it is false: nothing can leave the browser then. When it is true it proves nothing, so "online" is never taken as
 * "the console can be reached": a call is still sent and its answer judged as it comes.
 */
export function browserOffline(nav: { onLine?: boolean } | undefined = typeof navigator === "undefined" ? undefined : navigator): boolean {
  return nav?.onLine === false;
}

/**
 * The browser said it had no network when the call was to be sent, so it was not sent: nothing left the browser and
 * nothing changed. It is not kept to be sent later either: a kill sent by itself minutes after it was pressed is not
 * the owner's call. Only this path says "not sent"; a call that was handed to the network and broke is "not confirmed".
 */
export function notSentOffline(): Outcome {
  return {
    tone: "bad",
    headline: "Not sent",
    detail: "This browser is offline, so the call was not sent and nothing changed. It is not kept to be sent later: send it again once the page says live updates are on, or use another device.",
  };
}

export const UNREACHED_HEADLINE = "Not sent or not confirmed";

/**
 * The call was handed to the network and no answer of any kind came back: the console could not be reached, or the
 * connection broke. The browser does not say which, nor whether the request left it before that. So it may not have
 * been sent, or it may have reached the api and taken effect: both are said, and neither is guessed.
 */
export function unreachedOutcome(): Outcome {
  return {
    tone: "bad",
    headline: UNREACHED_HEADLINE,
    detail: "The console could not be reached: no answer came back, and this browser cannot tell whether the call left it. It may not have been sent, or it may have reached the api and taken effect. Check the armed and kill line at the top of the page and the audit log on the Operations page before sending it again.",
  };
}

/**
 * Sends one control call to the console's own route and says what came back, always: the api's answer in the shared
 * words, "not sent or not confirmed" when no answer of any kind came back, and "outcome unknown" when nothing came
 * in time. It never throws and never waits without end. When the browser says it has no network the call is not sent at all
 * (`notSentOffline`).
 */
export async function postControl(action: string, headers: Record<string, string>, body: Record<string, unknown>, timeoutMs: number = CONTROL_CALL_TIMEOUT_MS): Promise<Outcome> {
  if (browserOffline()) return notSentOffline();
  const gaveUp = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The wait ends at `timeoutMs` whatever the call is doing then: still connecting, or with its headers in and its
  // body not. An answer is never waited for past it.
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
        // A kill is not cancelled by a reload or a closed tab while it is out. Nothing else outlives its page.
        keepalive: action === "kill",
        signal: gaveUp.signal,
      });
      const parsed: unknown = await res.json().catch(() => null);
      return describeOutcome(action, res.status, parsed);
    } catch {
      return unreachedOutcome();
    }
  })();
  try {
    return await Promise.race([call, wait]);
  } finally {
    clearTimeout(timer);
  }
}

/** Whether leaving the page should be asked about first: a call that is out can be cancelled by a reload or a closed tab. */
export function askBeforeLeaving(e: { preventDefault: () => void; returnValue?: unknown }, calls: readonly ControlCall[]): void {
  if (!anySending(calls)) return;
  e.preventDefault();
  // Some browsers ask only when the return value is set as well.
  e.returnValue = "";
}

// Control calls on their way and their answers, as a list the control bar and the last-resort error screen each keep
// (components/client/control-outcome.ts, app/global-error.tsx). A call has a key. Two calls with one key are one
// call: the second is not begun while the first is out. Calls with different keys never wait for each other.

/**
 * A kill's key is its level and where it applies, so a kill is held back only by that same kill already on its way:
 * never by an arm, a disarm, a clear, a close, or a kill of another level or another scope. Every other call shares
 * one key: one of them at a time.
 */
export function controlKey(kind: string, state?: number, scope?: string): string {
  return kind === "kill" ? `kill:${state ?? 0}:${scope ?? "root"}` : "other";
}

const CALL_WORDS: Record<string, string> = { disarm: "Disarm", arm: "Arm", kill_clear: "Clear kill", close_delivery: "Close delivery" };

/** The call in the owner's words, said beside its answer so two answers on screen are not mistaken for each other. */
export function controlLabel(kind: string, state?: number, scope?: string): string {
  if (kind !== "kill") return CALL_WORDS[kind] ?? kind;
  return `Kill ${state ?? 0}, ${scope === undefined || scope === "root" ? "every engine" : `${scope.replaceAll("_", " ")} only`}`;
}

export interface ControlCall {
  key: string;
  label: string;
  /** Sent, and its answer is not in. */
  sending: boolean;
  /** The answer, once in. */
  outcome: Outcome | null;
  /** What the call is ("kill", "kill_clear", ...), and for a kill or a clear where it applies. */
  kind?: string;
  scope?: string;
  /**
   * A kill and a clear that covers it were on their way at the same time. The api takes them in an order that is not
   * known here: if the clear came second, the kill is off again although both lines say done.
   */
  clearRace?: boolean;
  /**
   * On a clear's line: the keys of the kills it covers whose answers were in when the clear was sent. Only those
   * lines are taken away when the clear is done (`endCall`).
   */
  settles?: readonly string[];
}

/** The call got no answer that settles it: it may still take effect after this. */
const mayStillLand = (o: Outcome): boolean => o.headline === "Outcome unknown" || o.headline === "Not confirmed" || o.headline === UNREACHED_HEADLINE;
const isKill = (c: ControlCall): boolean => c.key.startsWith("kill:");
/** A clear on `cleared` takes off a kill on `killed`: the same scope, or the clear is on every engine. */
const covers = (cleared: string | undefined, killed: string | undefined): boolean => (cleared ?? "root") === "root" || cleared === (killed ?? "root");

/**
 * The list after a call with `key` is begun, or null when that same call is already on its way (nothing is then
 * sent). A call still on its way keeps its place, and its answer will be shown when it comes. Answers already in
 * give way to the new call, with one exception: a kill's answer that did not say "done" (outcome unknown, not
 * confirmed, refused, not audited), or that is marked as crossed by a clear, stays until that same kill is sent
 * again, a later clear that covers it is done (`endCall`), or the owner dismisses it (`dismissCall`). Whether a kill
 * is on is never left off the screen by a later call that does not settle it.
 *
 * A kill begun while a clear that covers it is on its way, or was given up on with its outcome not known, marks
 * both lines (`clearRace`), and that clear's line stays beside the kill's.
 */
export function beginCall(calls: readonly ControlCall[], key: string, label: string, what: { kind?: string; scope?: string } = {}): ControlCall[] | null {
  if (calls.some((c) => c.key === key && c.sending)) return null;
  // A clear that covers this kill and may still land: on its way, or given up on with nothing known (the api may
  // still hold it, as when it was slow to answer). One that was done, or refused, is over.
  const crossed = (c: ControlCall) => what.kind === "kill" && c.kind === "kill_clear" && covers(c.scope, what.scope) && (c.sending || (c.outcome !== null && mayStillLand(c.outcome)));
  const kept = calls.filter((c) => c.sending || crossed(c) || (c.key !== key && isKill(c) && c.outcome !== null && (c.outcome.tone !== "good" || c.clearRace === true)));
  const raced = kept.some(crossed);
  // A clear notes which covered kills are answered now. A kill still on its way is not among them: its answer, and
  // the api's taking of it, may come after the clear.
  const scope = what.scope;
  const settles = what.kind === "kill_clear" && scope !== undefined ? kept.filter((c) => isKill(c) && !c.sending && covers(scope, c.scope)).map((c) => c.key) : [];
  const mine: ControlCall = {
    key,
    label,
    sending: true,
    outcome: null,
    ...(what.kind === undefined ? {} : { kind: what.kind }),
    ...(scope === undefined ? {} : { scope }),
    ...(raced ? { clearRace: true } : {}),
    ...(settles.length > 0 ? { settles } : {}),
  };
  return [...kept.map((c) => (crossed(c) ? { ...c, clearRace: true } : c)), mine];
}

/** What a line marked `clearRace` says, on the kill's line and on the clear's. */
export const CLEAR_RACE_WORDS = "A clear was in flight when this kill was sent. A clear takes off only the kill its page showed, never one set after it. If this kill was refused or failed, the clear may still have taken off the older one: check the kill line at the top of the page, and send the kill again if it is not on.";

/**
 * The list after the call with `key` got its answer. No other call's line is touched, with one exception: a clear
 * that is done takes away the lines of the kills it covers whose answers were in when the clear was sent (the
 * clear's `settles`, noted by `beginCall`). Those lines say to check, or to send the kill again, and the owner has
 * since taken that kill off on purpose. A kill that was still on its way when the clear was sent keeps its line,
 * whatever it ends as and whichever answer comes first: the api may take that kill after the clear, and a line that
 * says its outcome is not known must not go. A kill sent after the clear was (its line is below the clear's) keeps
 * its line and its mark for the same reason. A clear recorded with no scope takes nothing away.
 */
export function endCall(calls: readonly ControlCall[], key: string, outcome: Outcome): ControlCall[] {
  const at = calls.findIndex((c) => c.key === key && c.sending);
  if (at < 0) return [...calls];
  const mine = calls[at]!;
  const cleared = mine.kind === "kill_clear" && outcome.tone === "good";
  return calls.flatMap((c, i) => {
    if (i === at) return [{ ...c, sending: false, outcome }];
    if (cleared && i < at && isKill(c) && !c.sending && mine.settles?.includes(c.key) === true) return [];
    return [c];
  });
}

/**
 * A line that later calls do not replace (see `beginCall`): a kill's answer that did not say "done", or a line
 * marked as crossed. Such a line has a dismiss control beside it. A call still on its way is never one.
 */
export const isKept = (c: ControlCall): boolean => !c.sending && c.outcome !== null && (c.clearRace === true || (isKill(c) && c.outcome.tone !== "good"));

/** The list without the answered line of `key`: the owner has read it. A call still on its way is not taken off. */
export function dismissCall(calls: readonly ControlCall[], key: string): ControlCall[] {
  return calls.filter((c) => c.key !== key || c.sending);
}

export const anySending = (calls: readonly ControlCall[]): boolean => calls.some((c) => c.sending);
export const isSending = (calls: readonly ControlCall[], key: string): boolean => calls.some((c) => c.key === key && c.sending);
