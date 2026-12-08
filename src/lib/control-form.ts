/**
 * The account a control call names. The chosen one while the control read still lists it; otherwise the first listed
 * account, so a list that arrives after the bar first drew (the read failed, then recovered) is used without the owner
 * touching the field. An empty string means no account is known: the caller must not send.
 */
export function pickAccount(chosen: string, accounts: readonly string[]): string {
  return accounts.includes(chosen) ? chosen : (accounts[0] ?? "");
}

/** When an arming of `hours` confirmed at `sentMs` ends, as the api wants it; "" when `hours` is not a number. */
export function armExpiry(sentMs: number, hours: number): string {
  return Number.isFinite(hours) ? new Date(sentMs + hours * 3_600_000).toISOString() : "";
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
 * A kill and the clearing of a kill need no list and are never refused here. An arm or a disarm names an account. A
 * close picked from a row of the delivery list (`pickedId`) is sent only while that list is current and still holds
 * that delivery, long and open: a list read again without it means it was closed, or is gone. A close whose id the
 * owner typed is not held to the list.
 */
export function sendRefusal(p: { kind: string; account: string; pickedId?: string; deliveries: readonly ListedDelivery[] | null; listsLate: boolean }): "no_account" | "late_row" | "gone_row" | null {
  if ((p.kind === "arm" || p.kind === "disarm") && p.account === "") return "no_account";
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
  if (status === 502) return { tone: "bad", headline: "Not confirmed", detail: "The api could not be reached. The call may or may not have taken effect: check the audit log on the Operations page." };
  return { tone: "bad", headline: "Refused", detail: `Nothing changed. Codes: ${codes}.` };
}

