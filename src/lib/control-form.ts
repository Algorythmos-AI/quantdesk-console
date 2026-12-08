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

export function describeOutcome(action: string, status: number, body: unknown): Outcome {
  const b = (body && typeof body === "object" ? body : {}) as { error?: string; codes?: string[]; audit?: { seq?: number } | null };
  if (status >= 200 && status < 300) {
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
  if (status === 502) return { tone: "bad", headline: "Not confirmed", detail: "The api could not be reached. The call may or may not have taken effect: check the audit log on the Operations page." };
  // Only the api's own refusal (a 4xx) says that nothing changed. A server error, or an error page from the edge
  // (520 to 524), can come after the effect: that is not known from here, and is never worded as a refusal.
  if (status >= 400 && status < 500) return { tone: "bad", headline: "Refused", detail: `Nothing changed. Codes: ${codes}.` };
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
 * Sends one control call to the console's own route and says what came back, always: the api's answer in the shared
 * words, "not confirmed" when the route could not be reached, and "outcome unknown" when nothing came in time. It
 * never throws and never waits without end.
 */
export async function postControl(action: string, headers: Record<string, string>, body: Record<string, unknown>, timeoutMs: number = CONTROL_CALL_TIMEOUT_MS): Promise<Outcome> {
  const gaveUp = new AbortController();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    gaveUp.abort();
  }, timeoutMs);
  try {
    const res = await fetch(`/api/control/${action}`, { method: "POST", headers, body: JSON.stringify(body), credentials: "same-origin", signal: gaveUp.signal });
    const parsed: unknown = await res.json().catch(() => null);
    if (late) return unknownOutcome(timeoutMs);
    return describeOutcome(action, res.status, parsed);
  } catch {
    return late ? unknownOutcome(timeoutMs) : describeOutcome(action, 502, null);
  } finally {
    clearTimeout(timer);
  }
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
}

/**
 * The list after a call with `key` is begun, or null when that same call is already on its way (nothing is then
 * sent). Answers already in are replaced by the new call, as one answer was replaced by the next call before; a call
 * still on its way keeps its place, and its answer will be shown when it comes.
 */
export function beginCall(calls: readonly ControlCall[], key: string, label: string): ControlCall[] | null {
  if (calls.some((c) => c.key === key && c.sending)) return null;
  return [...calls.filter((c) => c.sending), { key, label, sending: true, outcome: null }];
}

/** The list after the call with `key` got its answer. No other call's line is touched. */
export function endCall(calls: readonly ControlCall[], key: string, outcome: Outcome): ControlCall[] {
  return calls.map((c) => (c.key === key && c.sending ? { ...c, sending: false, outcome } : c));
}

export const anySending = (calls: readonly ControlCall[]): boolean => calls.some((c) => c.sending);
export const isSending = (calls: readonly ControlCall[], key: string): boolean => calls.some((c) => c.key === key && c.sending);
