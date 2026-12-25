import { deskStateOf } from "./desk-state";
import { CONTROL_LATE_AFTER_S, type Read } from "./safety";
import { bothTimes } from "./standing-switch";
import type { ControlState } from "./types";

// Whether the desk is armed now, said beside the state of automatic arming. The two are not one: a standing yes that
// is withdrawn after tonight's arming was taken ends later nights only, so "Off" alone would hide that tonight still
// trades. It is read from the account's own arm in the control state, as the line at the top of every page is, so an
// arming given by hand counts too. What automatic arming says of its night is not asked.

export interface ArmedNow {
  /** The accounts armed now, each with its end in words and the seconds left at the draw. */
  armed: { account: string; until: string; endsInS: number }[];
  /** Accounts said to be armed whose end cannot be read. */
  unread: string[];
  /** A kill is in force: the arming stands, and it is not said that the desk trades. */
  killed: boolean;
  /** How old the control state was at the draw; null when that is not known. */
  ageS: number | null;
}

/** What one read of the control state says of it; null when the read failed or lists no account, so nothing is known. */
export function armedNowOf(control: Read<ControlState>, now: Date, drawnAtMs: number = now.getTime()): ArmedNow | null {
  const desk = deskStateOf(control, now, drawnAtMs);
  if (!control.ok || desk === null || control.data.arms.length === 0) return null;
  const { arms } = control.data;
  const untilOf = (account: string) => bothTimes(arms.find((a) => a.account_ref === account)?.record?.expires_at ?? null);
  return {
    armed: desk.armed.flatMap((account) => {
      const until = untilOf(account);
      return until === null ? [] : [{ account, until, endsInS: desk.endsInS[account]! }];
    }),
    unread: arms.flatMap((a) => (a.armed && bothTimes(a.record?.expires_at ?? null) === null ? [a.account_ref] : [])),
    killed: desk.kills.length > 0,
    ageS: desk.ageS,
  };
}

export interface ArmedNowWords {
  state: "armed" | "not_armed" | "not_known";
  /** Null when the desk is not armed: there is then nothing to add. */
  words: string | null;
}

/** What ends a night that is armed. Automatic arming being off does not. */
export const ENDS_IT = "Stop, or Disarm on the Live page, ends it";
const NOT_KNOWN = "It is not known whether the desk is armed now, and so whether it still trades tonight";

/** The words for a read and the seconds since its draw reached the browser: an arming that has ended since is not armed. */
export function armedNowWords(r: ArmedNow | null, sinceDrawS: number): ArmedNowWords {
  const late = r === null || r.ageS === null || r.ageS + sinceDrawS > CONTROL_LATE_AFTER_S;
  if (late) return { state: "not_known", words: `${NOT_KNOWN}. ${ENDS_IT} if it is.` };
  const armed = r.armed.filter((a) => a.endsInS - sinceDrawS > 0);
  const unread = r.unread.length > 0 ? `on ${r.unread.join(", ")}` : null;
  if (armed.length === 0) return unread === null ? { state: "not_armed", words: null } : { state: "not_known", words: `${NOT_KNOWN}: the end of the arming ${unread} could not be read. ${ENDS_IT} if it is.` };
  const until = armed.length === 1 ? `, until ${armed[0]!.until}` : `: ${armed.map((a) => `${a.account} until ${a.until}`).join("; ")}`;
  const rest = unread === null ? "" : ` It is not known whether it is armed ${unread}.`;
  const what = r.killed ? "That arming stands until then" : "It still trades until then";
  return { state: "armed", words: `The desk is armed now${until}. ${what}, whatever automatic arming says. ${ENDS_IT}.${rest}` };
}
