"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { pickAccount, sendRefusal, type Outcome } from "@/lib/control-form";
import { envGate, type EnvGate, type EnvView } from "@/lib/desk-env";
import { KNOWN_ENGINES } from "@/lib/engines";
import { envWords } from "@/lib/env";
import { usd } from "@/lib/format";
import {
  ACCOUNT_LABEL,
  afterAttempt,
  beginStanding,
  CROSSED_WORDS,
  EMPTY_GRANT,
  endStanding,
  GRANT,
  grantBody,
  grantFigures,
  grantHeaders,
  grantProblems,
  NO_CALLS,
  postStanding,
  REVOKE,
  revokeBody,
  revokeHeaders,
  withdrawNames,
  type GrantForm,
  type StandingAction,
  type StandingCalls,
  type StandingFigures,
} from "@/lib/standing-switch";
import { controlListsNow, subscribeControlLists } from "./control-bar-host";
import { NOT_CURRENT_AFTER_S, useOlderThan } from "./currency";
import { askConsole } from "./reach";

// The two controls of the switch page: withdrawing the standing yes for automatic arming (one button, one confirm, no
// code) and giving it (the limits, a review, the one-time code). They are drawn outside every part of the page that
// waits for a read or can fail, and take nothing of the state: no state and no failed read takes the withdrawal away.
// Neither says what the state is now: the api's answer is shown, and the page is read again.

// ---- the calls, kept outside any component so an answer is still on screen when the page is drawn anew ---------------

let calls: StandingCalls = NO_CALLS;
/** The one sent last: its line is the first. */
let latest: StandingAction | null = null;
const listeners = new Set<() => void>();
const callsNow = (): StandingCalls => calls;
const noCalls = (): StandingCalls => NO_CALLS;
const subscribeCalls = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
// A reload or a closed tab can cancel a call that is out: the browser asks before leaving while one is.
const beforeLeaving = (e: BeforeUnloadEvent) => {
  e.preventDefault();
  e.returnValue = "";
};
function take(next: StandingCalls): void {
  calls = next;
  if (calls[GRANT].sending || calls[REVOKE].sending) window.addEventListener("beforeunload", beforeLeaving);
  else window.removeEventListener("beforeunload", beforeLeaving);
  for (const fn of [...listeners]) fn();
}
/** Marks the call as begun at once, not at the next draw: false when it may not be sent now, and nothing is then sent. */
function begin(action: StandingAction): boolean {
  const next = beginStanding(calls, action);
  if (next === null) return false;
  latest = action;
  take(next);
  return true;
}
const end = (action: StandingAction, outcome: Outcome) => take(endStanding(calls, action, outcome));

// ---- the parts -------------------------------------------------------------------------------------------------------

const field = "border-border bg-background min-h-11 w-full rounded-md border px-3 text-sm";
const LABEL: Record<StandingAction, string> = { [GRANT]: "Give the standing yes", [REVOKE]: "Withdraw the standing yes" };

/** What a withdrawal says before it is confirmed. Its account is named when one is known; nothing here is required to send it but a pick among several. */
export function WithdrawConfirm({ accounts, named, onName }: { accounts: readonly string[]; named: string; onName: (v: string) => void }) {
  return (
    <div className="space-y-3 text-sm">
      <p>
        This turns automatic arming off{accounts.length === 1 ? ` on ${accounts[0]}` : ""}: the system no longer arms itself. It needs no code.
      </p>
      <p>A desk that is armed now stays armed: to stop it, use Stop at the top of this page, or Disarm on the Live page.</p>
      {accounts.length > 1 ? (
        <label className="block">
          Account
          <select className={field} value={pickAccount(named, accounts)} onChange={(e) => onName(e.target.value)} required>
            <option value="">Pick the account</option>
            {accounts.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </label>
      ) : null}
      {accounts.length === 0 ? (
        <>
          <p className="text-warn">The account list is not in, so this names no account unless you type its label. It can be sent either way; the api may refuse one that names none.</p>
          <label className="block">
            Account label, if you know it (never an account number)
            <input className={field} value={named} onChange={(e) => onName(e.target.value)} pattern={ACCOUNT_LABEL} title="A label such as paper-main: small letters, digits and dashes" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
          </label>
        </>
      ) : null}
    </div>
  );
}

type TextField = Exclude<keyof GrantForm, "budgets">;

export interface GiveFormProps {
  form: GrantForm;
  /** The second step: what is agreed to, the limits again, and the one-time code. */
  review: boolean;
  accounts: readonly string[];
  engines: readonly string[];
  /** The picked account's environment, by the same function as the strip's badge and the arm form (lib/desk-env.ts). */
  env: EnvGate;
  refusal: "no_account" | "pick_account" | null;
  problems?: readonly string[];
  onChange: (k: TextField, v: string) => void;
  onBudget: (engine: string, v: string) => void;
}

/** A standing yes is for the PAPER account only, and only while a current snapshot says that is what it is. */
const offered = (env: EnvGate): boolean => env.env === "paper" && env.armable;

/** The form to give the standing yes. It has no default: no account, no figure and no code is filled in for the owner. */
export function GiveForm({ form, review, accounts, engines, env, refusal, problems = [], onChange, onBudget }: GiveFormProps) {
  const account = pickAccount(form.account, accounts);
  const text = (k: TextField) => ({ className: field, value: form[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(k, e.target.value) });
  return (
    <div className="space-y-3">
      {review ? null : (
        <label className="block text-sm">
          Account
          <select className={field} value={account} onChange={(e) => onChange("account", e.target.value)} required>
            <option value="">Pick the account</option>
            {accounts.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </label>
      )}
      {refusal === "no_account" ? (
        <p className="text-bad text-sm" data-testid="give-no-account">The account list is not in: it is still being read, or it could not be read. So there is no account to name, and nothing can be given now.</p>
      ) : null}
      {refusal === "pick_account" ? (
        <p className="text-muted-foreground text-sm">{review ? "The account that was picked is no longer listed. Go back and pick it again." : "No account is picked for you."}</p>
      ) : null}
      {account === "" ? null : offered(env) ? (
        <p className="text-sm" data-testid="give-env">
          Environment of {account}: <strong>{envWords(env.env, false)}</strong>
        </p>
      ) : (
        <p className="text-bad text-sm" data-testid="give-env-blocked">
          {envWords(env.env, env.late)}: automatic arming is for a PAPER account that a current snapshot names as one, so it is not offered here.
        </p>
      )}
      {review ? (
        <>
          <GiveReview account={account} figures={grantFigures(form, engines)} />
          <label className="block text-sm">
            One-time step-up code (from the owner&apos;s authenticator)
            <input {...text("code")} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
          </label>
        </>
      ) : (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Dollar limits (no defaults: type each one)</legend>
          {engines.map((e) => (
            <label key={e} className="block text-sm">
              Budget, {e.replaceAll("_", " ")} (US$)
              <input className={field} inputMode="decimal" value={form.budgets[e] ?? ""} onChange={(ev) => onBudget(e, ev.target.value)} />
            </label>
          ))}
          <label className="block text-sm">Most it may lose on one trade (US$)<input {...text("trade")} inputMode="decimal" /></label>
          <label className="block text-sm">Most it may lose in a day (US$)<input {...text("day")} inputMode="decimal" /></label>
          <label className="block text-sm">Most it may lose in a week (US$)<input {...text("week")} inputMode="decimal" /></label>
          <label className="block text-sm">Most positions at once<input {...text("positions")} inputMode="numeric" /></label>
          <label className="block text-sm">Most gross exposure (US$)<input {...text("gross")} inputMode="decimal" /></label>
        </fieldset>
      )}
      <div role="status">
        {problems.length > 0 ? (
          <ul className="text-bad list-disc pl-5 text-sm" data-testid="give-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        ) : null}
      </div>
    </div>
  );
}

/** What the owner agrees to, said before the code is asked for. */
function GiveReview({ account, figures }: { account: string; figures: StandingFigures }) {
  return (
    <div className="bg-muted space-y-2 rounded-md p-3 text-sm" data-testid="give-review">
      <p className="font-medium">You are giving a standing yes{account === "" ? "" : ` on ${account}`}. You agree that:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>It is for the <strong>PAPER</strong> account only.</li>
        <li>The system arms itself each trading day when every check is green, without asking you again, until you withdraw it or a stop suspends it.</li>
        <li>The first automatic night is one contract and one trade.</li>
      </ul>
      <p className="font-medium">With these limits:</p>
      <ul className="list-disc pl-5">
        {figures.budgets.map((b) => (
          <li key={b.engine}>Budget, {b.engine.replaceAll("_", " ")}: {usd(b.usd)}</li>
        ))}
        <li>Most lost on one trade: {usd(figures.per_trade_max_loss_usd)}</li>
        <li>Most lost in a day: {usd(figures.per_day_max_loss_usd)}</li>
        <li>Most lost in a week: {usd(figures.per_week_max_loss_usd)}</li>
        <li>Most gross exposure: {usd(figures.max_gross_usd)}</li>
        <li>Most positions: {figures.max_positions}</li>
      </ul>
    </div>
  );
}

/** The answers to the last grant and the last withdrawal, the one sent last first. */
function Results({ now }: { now: StandingCalls }) {
  const order: StandingAction[] = latest === GRANT ? [GRANT, REVOKE] : [REVOKE, GRANT];
  const shown = order.filter((a) => now[a].sending || now[a].outcome !== null);
  return (
    <div role="status" aria-live="polite" data-testid="switch-result" className="space-y-1">
      {shown.map((a, i) => {
        const { outcome, crossed } = now[a];
        return (
          <p key={a} className="flex flex-wrap items-center gap-2 text-sm" data-call={a}>
            {outcome ? <Badge tone={outcome.tone}>{outcome.headline}</Badge> : <Badge tone="warn" unknown>Sending: {LABEL[a]}</Badge>}
            <span>{outcome ? `${i > 0 ? "Before that. " : ""}${LABEL[a]}: ${outcome.detail}` : "Sent, no answer yet. Its answer will show here."}</span>
            {crossed ? <span className="text-warn basis-full font-semibold" data-testid="switch-crossed">{CROSSED_WORDS}</span> : null}
          </p>
        );
      })}
    </div>
  );
}

export interface StandingSwitchProps {
  /** The accounts the control state lists now: the only ones a standing yes may be given on. */
  accounts: readonly string[];
  /** The accounts a withdrawal may name: also the last ones known when the read has failed. */
  known?: readonly string[];
  engines: readonly string[];
  envs: Readonly<Record<string, EnvView>>;
  /** The lists were last confirmed too long ago to give a yes on them. A withdrawal does not ask. */
  listsLate: boolean;
}

export function StandingSwitch({ accounts, known = accounts, engines, envs, listsLate }: StandingSwitchProps) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<StandingAction | null>(null);
  const [form, setForm] = useState<GrantForm>(EMPTY_GRANT);
  const [named, setNamed] = useState("");
  const [review, setReview] = useState(false);
  // The problems are said from the first try to go on, and then follow what is typed.
  const [tried, setTried] = useState(false);
  const now = useSyncExternalStore(subscribeCalls, callsNow, noCalls);

  const account = pickAccount(form.account, accounts);
  const env = envGate(account ? (envs[account] ?? null) : null, listsLate);
  const refusal = sendRefusal({ kind: "arm", account, listed: accounts.length, deliveries: null, listsLate });
  const figures = grantFigures(form, engines);
  const problems = grantProblems(figures, account);
  const mayGive = refusal === null && offered(env);

  const open = (a: StandingAction) => {
    setPending(a);
    dialog.current?.showModal();
  };
  // However the dialog goes (sent, Cancel, Escape), the one-time code and the account are not kept past it.
  const closed = () => {
    setPending(null);
    setReview(false);
    setTried(false);
    setNamed("");
    setForm(afterAttempt);
  };
  const close = () => {
    dialog.current?.close();
    closed();
  };

  const send = async (action: StandingAction, headers: Record<string, string>, body: Record<string, unknown>) => {
    if (!begin(action)) return;
    // The dialog goes now, not when the answer comes: the withdrawal is in reach while a grant is out.
    close();
    end(action, await postStanding(action, headers, body));
    // The state is the api's: it is read again, and only once the console answers (client/reach.ts).
    if (await askConsole()) router.refresh();
  };
  const submit = () => {
    if (pending === REVOKE) return void send(REVOKE, revokeHeaders(), revokeBody(known, named));
    if (pending !== GRANT || !mayGive) return;
    if (problems.length > 0) {
      setTried(true);
      setReview(false);
      return;
    }
    if (!review) return setReview(true);
    void send(GRANT, grantHeaders(form.code), grantBody(account, env.env, figures));
  };
  const held = pending !== null && beginStanding(now, pending) === null;

  return (
    <section aria-labelledby="switch-controls-h" className="border-border bg-card rounded-card space-y-3 border p-4">
      <h2 id="switch-controls-h" className="text-base font-semibold">Withdraw or give your standing yes</h2>
      {/* Off first, and easier than on: the control that starts risk is a plain outline button, as Arm is. */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div role="group" aria-labelledby="sw-off-h" className="border-bad/40 bg-bad-bg/40 rounded-card border p-3">
          <p id="sw-off-h" className="text-bad mb-2 text-xs font-semibold">Turn it off: no code needed</p>
          <Button variant="danger" aria-haspopup="dialog" data-testid="withdraw-open" onClick={() => open(REVOKE)}>Withdraw…</Button>
        </div>
        <div role="group" aria-labelledby="sw-on-h" className="border-border rounded-card border p-3">
          <p id="sw-on-h" className="text-muted-foreground mb-2 text-xs font-semibold">Turn it on: your limits and a one-time code</p>
          <Button variant="outline" aria-haspopup="dialog" data-testid="give-open" onClick={() => open(GRANT)}>Give the standing yes…</Button>
        </div>
      </div>
      <Results now={now} />
      <dialog ref={dialog} aria-labelledby="switch-dialog-h" onClose={closed} className="bg-card text-foreground border-border m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border p-4 backdrop:bg-black/50">
        {pending ? (
          <form
            method="dialog"
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <h3 id="switch-dialog-h" className="text-base font-semibold">{LABEL[pending]}</h3>
            {pending === REVOKE ? (
              <WithdrawConfirm accounts={known} named={named} onName={setNamed} />
            ) : (
              <GiveForm
                form={form}
                review={review}
                accounts={accounts}
                engines={engines}
                env={env}
                refusal={refusal === "no_account" || refusal === "pick_account" ? refusal : null}
                problems={tried ? problems : []}
                onChange={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
                onBudget={(e, v) => setForm((f) => ({ ...f, budgets: { ...f.budgets, [e]: v } }))}
              />
            )}
            {held ? (
              <p className="text-warn text-sm" data-testid="call-out">
                {pending === REVOKE ? "This withdrawal is on its way and has no answer yet, so it is not sent a second time." : "Another call is on its way and has no answer yet, so this one is not sent now. A withdrawal can always be sent."}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>Cancel</Button>
              {pending === GRANT && review ? <Button type="button" variant="outline" onClick={() => setReview(false)}>Back</Button> : null}
              {pending === REVOKE ? (
                <Button type="submit" variant="danger" disabled={held}>Withdraw it</Button>
              ) : (
                <Button type="submit" disabled={held || !offeredOrUnpicked(account, env)}>{review ? LABEL[GRANT] : "Review"}</Button>
              )}
            </div>
          </form>
        ) : null}
      </dialog>
    </section>
  );
}

/** With no account picked the button is on, and the form asks for one; an account it is not offered on turns it off. */
const offeredOrUnpicked = (account: string, env: EnvGate): boolean => account === "" || offered(env);

// ---- on the page -----------------------------------------------------------------------------------------------------

const NONE: readonly string[] = [];
/** The accounts this browser last knew. Kept outside any component: a later read that failed does not take them away. */
let known: readonly string[] = NONE;
function knownNow(): readonly string[] {
  const { accounts, envs } = controlListsNow().lists;
  const next = withdrawNames(accounts, known, envs);
  if (next.length !== known.length || next.some((a, i) => a !== known[i])) known = next;
  return known;
}
const EMPTY_LISTS = { lists: { accounts: [], engines: [...KNOWN_ENGINES], deliveries: null, envs: {} }, stamp: null };

/**
 * The two controls with the lists the page last read (the ones the owner controls use, client/control-bar-host.tsx).
 * Drawn at once with what is known, and never waiting for a read.
 */
export function StandingSwitchHost() {
  const h = useSyncExternalStore(subscribeControlLists, controlListsNow, () => EMPTY_LISTS as ReturnType<typeof controlListsNow>);
  const names = useSyncExternalStore(subscribeControlLists, knownNow, () => NONE);
  const late = useOlderThan(h.stamp, NOT_CURRENT_AFTER_S);
  return <StandingSwitch accounts={h.lists.accounts} known={names} engines={h.lists.engines} envs={h.lists.envs} listsLate={late} />;
}
