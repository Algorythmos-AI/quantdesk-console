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
