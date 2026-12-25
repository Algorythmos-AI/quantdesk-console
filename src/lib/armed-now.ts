import { deskStateOf } from "./desk-state";
import { CONTROL_LATE_AFTER_S, label, type Read } from "./safety";
import { bothTimes } from "./standing-switch";
import type { ControlState } from "./types";

// Whether the desk is armed now, said beside the state of automatic arming. The two are not one: a standing yes that
// is withdrawn after tonight's arming was taken ends later nights only, so "Off" alone would hide that tonight can
// still trade. It is read from the account's own arm in the control state, as the line at the top of every page is, so an
// arming given by hand counts too. What automatic arming says of its night is not asked.

export interface ArmedNow {
  /** The accounts armed now, each with its end in words and the seconds left at the draw. */
  armed: { account: string; until: string; endsInS: number }[];
  /** Accounts said to be armed whose end cannot be read. */
  unread: string[];
  /** A kill is in force on the whole desk, or on every engine the arming gives a budget: the arming stands, and it is not said that the desk can trade. */
  killed: boolean;
  /** The engines a kill of their own stops while others can still trade. `unread`: the kill file could not be read, which counts as on. */
  stopped: { engine: string; unread: boolean }[];
  /** How old the control state was at the draw; null when that is not known. */
  ageS: number | null;
}

/** What one read of the control state says of it; null when the read failed or lists no account, so nothing is known. */
export function armedNowOf(control: Read<ControlState>, now: Date, drawnAtMs: number = now.getTime()): ArmedNow | null {
  const desk = deskStateOf(control, now, drawnAtMs);
  if (!control.ok || desk === null || control.data.arms.length === 0) return null;
  const { arms } = control.data;
  const untilOf = (account: string) => bothTimes(arms.find((a) => a.account_ref === account)?.record?.expires_at ?? null);
  const stopped = desk.kills.flatMap((k) => (k.where === "root" ? [] : [{ engine: k.where, unread: k.level === null }]));
  // Only an engine with a budget above 0 can trade. A budget that cannot be read makes the whole read fail (lib/reads.ts).
  const funded = arms.flatMap((a) => (desk.armed.includes(a.account_ref) ? (a.record?.budgets ?? []).flatMap((b) => (b.usd > 0 ? [b.engine] : [])) : []));
  const killed = desk.kills.some((k) => k.where === "root") || (stopped.length > 0 && funded.every((engine) => stopped.some((s) => s.engine === engine)));
  return {
    armed: desk.armed.flatMap((account) => {
      const until = untilOf(account);
      return until === null ? [] : [{ account, until, endsInS: desk.endsInS[account]! }];
    }),
    unread: arms.flatMap((a) => (a.armed && bothTimes(a.record?.expires_at ?? null) === null ? [a.account_ref] : [])),
    killed,
    stopped: killed ? [] : stopped,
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
const NOT_KNOWN = "It is not known whether the desk is armed now, and so whether it can still trade tonight";
const CAN_TRADE = "can still trade until then";
/** One engine's switch stops that engine only: which, and that the others go on. */
const stoppedWords = (stopped: ArmedNow["stopped"]): string => `${stopped.map((s) => `${s.engine === stopped[0]!.engine ? "The" : "the"} kill switch of ${label(s.engine)} ${s.unread ? "could not be read, which counts as on" : "is on"}`).join("; ")}: the others ${CAN_TRADE}`;

/** The words for a read and the seconds since its draw reached the browser: an arming that has ended since is not armed. */
export function armedNowWords(r: ArmedNow | null, sinceDrawS: number): ArmedNowWords {
  const late = r === null || r.ageS === null || r.ageS + sinceDrawS > CONTROL_LATE_AFTER_S;
  if (late) return { state: "not_known", words: `${NOT_KNOWN}. ${ENDS_IT} if it is.` };
  const armed = r.armed.filter((a) => a.endsInS - sinceDrawS > 0);
  const unread = r.unread.length > 0 ? `on ${r.unread.join(", ")}` : null;
  if (armed.length === 0) return unread === null ? { state: "not_armed", words: null } : { state: "not_known", words: `${NOT_KNOWN}: the end of the arming ${unread} could not be read. ${ENDS_IT} if it is.` };
  const until = armed.length === 1 ? `, until ${armed[0]!.until}` : `: ${armed.map((a) => `${a.account} until ${a.until}`).join("; ")}`;
  const rest = unread === null ? "" : ` It is not known whether it is armed ${unread}.`;
  const what = r.killed ? "That arming stands until then" : r.stopped.length > 0 ? stoppedWords(r.stopped) : `It ${CAN_TRADE}`;
  return { state: "armed", words: `The desk is armed now${until}. ${what}, whatever automatic arming says. ${ENDS_IT}.${rest}` };
}
