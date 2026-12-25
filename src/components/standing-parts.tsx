import { Power, Scale } from "lucide-react";
import type { ReactNode } from "react";
import { AgedWords, Sourced } from "@/components/client/ages";
import { ArmLimits } from "@/components/desk-parts";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { failureWords } from "@/lib/failure-words";
import { isStale } from "@/lib/freshness";
import { CONTROL_LATE_AFTER_S, controlFreshness } from "@/lib/safety";
import { stampNow } from "@/lib/stamp";
import { bothTimes, matchWords, switchHead, type AnswerAge, type StandingFigures, type StandingRead } from "@/lib/standing-switch";
import type { ArmRecord } from "@/lib/types";

// What the switch page draws from its read of the control state: the state in words, and the limits the standing yes
// covers. Both take the read as it came, a failed one included, and draw what is not known as not known.

/**
 * The state of automatic arming: a badge (an icon and a word, never colour alone) and one sentence. It is judged by
 * the age of the answer it came from, as the armed line is (`controlFreshness`): an answer past its limit is "late",
 * one with no usable time is of an age not known, and a current one turns late in the browser when no new draw comes,
 * its sentence too. `armedNow`: whether the desk is armed now, whatever this state is (client/armed-now.tsx).
 */
export function SwitchStateCard({ read, now, armedNow }: { read: StandingRead; now: Date; armedNow?: ReactNode }) {
  const cf = read.ok && read.asOf !== null ? controlFreshness(read.asOf, now) : null;
  const age: AnswerAge = cf === null || cf.state === "unknown" ? "unknown" : isStale(cf) ? "late" : "current";
  const v = read.view;
  const head = switchHead(v, age);
  const said = (as: AnswerAge) => (
    <>
      <p className="mt-2 text-sm font-medium" data-testid="switch-sentence">{switchHead(v, as).sentence}</p>
      {v.state !== "not_known" && as !== "current" ? (
        <p className="text-warn mt-1 text-sm" data-testid="switch-late">
          {as === "late" ? "The answer this comes from is late: it may no longer hold. Do not count on it being off." : "The answer this comes from carries no usable time, so it is not known how old it is. Do not count on it being off."}
        </p>
      ) : null}
    </>
  );
  const given = v.granted === true ? bothTimes(v.grantedAt) : null;
  const reported = bothTimes(v.reportedAt);
  return (
    <Card aria-labelledby="switch-state-h" data-testid="switch-state" data-state={v.state}>
      <CardTitle id="switch-state-h" icon={Power}>Automatic arming</CardTitle>
      <p className="mt-2 flex flex-wrap items-center gap-2">
        <Sourced f={cf} stamp={stampNow()} lateAfterS={CONTROL_LATE_AFTER_S}>
          <Badge tone={head.tone} unknown={head.unknown} size="md">{head.word}</Badge>
        </Sourced>
      </p>
      <AgedWords f={cf} stamp={stampNow()} lateAfterS={CONTROL_LATE_AFTER_S} late={said("late")}>{said(age)}</AgedWords>
      {armedNow}
      {!read.ok ? <p className="text-warn mt-1 text-sm">{failureWords(read)}</p> : null}
      {v.state === "on" && v.figuresMatch === null ? (
        <p className="text-warn mt-1 text-sm">
          {v.notChecked ? "The server has not checked its limits yet: see below." : "Whether its limits are the ones the server holds now is not known: see below."}
        </p>
      ) : null}
      {given !== null || reported !== null ? (
        <p className="text-muted-foreground mt-2 text-xs">
          {given !== null ? <>Your yes was given {given}. </> : null}
          {reported !== null ? <>The order service last reported {reported}.</> : null}
        </p>
      ) : null}
    </Card>
  );
}

/** The Live page's own list of an arming's limits draws these six figures and nothing else of a record. */
const asRecord = (f: StandingFigures): ArmRecord => ({ ...f, account_ref: "", issued_at: "", expires_at: "" });

/**
 * The limits the standing yes was given for, listed as the Live page lists an arming's, and whether the api says they
 * are the ones the server holds now. When it is off there is nothing to match, so that is left out. No figure is
 * drawn that could not be read in full.
 */
export function SwitchLimitsCard({ read }: { read: StandingRead }) {
  const v = read.view;
  const m = matchWords(v);
  const checked = bothTimes(v.checkedAt);
  const none = !read.ok
    ? "The limits could not be read, so none are drawn."
    : v.granted === false
      ? "No standing yes is in force, so it covers no limits."
      : "The api's answer carries no limits this page can read, so none are drawn.";
  return (
    <Card aria-labelledby="switch-limits-h" data-testid="switch-limits">
      <CardTitle id="switch-limits-h" icon={Scale}>The limits it covers</CardTitle>
      {v.figures !== null ? (
        <div className="text-sm">
          {v.granted !== true ? <p className="text-muted-foreground mt-1 text-xs">The limits of the last standing yes, shown for reference: it is not in force.</p> : null}
          <ArmLimits rec={asRecord(v.figures)} />
        </div>
      ) : (
        <p className="text-muted-foreground mt-2 text-sm">{none}</p>
      )}
      {v.state !== "off" ? (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-sm" data-testid="switch-match" data-match={m.word.replaceAll(" ", "-")}>
          <Badge tone={m.tone} unknown={m.word === "not known" || m.word === "not checked yet"}>Matches the server: {m.word}</Badge>
          {m.detail ? <span>{m.detail}</span> : null}
          {checked !== null ? <span className="text-muted-foreground text-xs">{`Last checked ${checked}.`}</span> : null}
        </p>
      ) : null}
    </Card>
  );
}
