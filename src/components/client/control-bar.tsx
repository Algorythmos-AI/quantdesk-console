"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { armExpiry, armProblems as armProblemsOf, CLEAR_RACE_WORDS, CONTROL_CALL_HEADERS, controlKey, controlLabel, isKept, isSending, KILL_EFFECT, KILL_WORDS, killBody, pickAccount, postControl, sendRefusal, sentNow } from "@/lib/control-form";
import { clearRefusal, killOnFileWords } from "@/lib/clear-seen";
import { armEndProblem, armLengthHint } from "@/lib/arm-end";
import { usd } from "@/lib/format";
import { askConsole } from "./reach";
import { subscribeEvery } from "./use-now";
import { beginControlPost, controlCallsNow, dismissControlCall, endControlPost, subscribeControlOutcome } from "./control-outcome";
import { nyStamp } from "@/lib/ny";
import { envGate, type EnvView } from "@/lib/desk-env";
import { envWords } from "@/lib/env";
import type { KillOnFile, KillsOnFile } from "@/lib/types";

/**
 * The owner's controls: kill 1/2/3, clear a kill (with the step-up code), disarm, arm, and close a delivered position. Every call goes to the console's own `/api/control/*`, which carries
 * the Access token the browser already has to the api. Nothing here decides anything: the api's answer, with the
 * audit entry it wrote (or the fact that it could not), is shown as it came. Arming has no default dollar figure: the
 * owner types every one, sees them again in the confirm step, and must give the one-time step-up code.
 *
 * The api's answers are held outside this component (control-outcome.ts), so they stay on screen when the bar is drawn
 * anew. A kill is never held back by another call: it is sent while an arm, a disarm, a clear or a close is still on
 * its way, and each call's answer is shown on its own line. Only the very same kill (same level, same scope) is not
 * sent twice at once, and of the other calls one is out at a time. The dialog closes the moment a call is sent, so
 * the kill buttons are never behind it; a call with no answer in time is said as "outcome unknown", never left blank.
 *
 * No account is picked for the owner. An arm or a disarm is sent only for an account picked in its dialog.
 */
/** A delivery as the api lists it (`GET /deliveries`): an id, never a symbol. */
export interface DeliveryItem {
  id: string;
  qty: number;
  kind: "exercise" | "assignment" | null;
  date: string;
  closed: boolean;
}

export interface ControlBarProps {
  accounts: string[];
  engines: string[];
  /** null: the list could not be read, or the snapshot does not carry it; the dialog then takes a typed id. */
  deliveries?: DeliveryItem[] | null;
  /** The lists above were last confirmed too long ago to act on a row of them (client/control-bar-host.tsx). */
  listsLate?: boolean;
  /** How long ago that was, in words that keep counting. */
  listsAge?: React.ReactNode;
  /** Each account's environment from its latest snapshot (D-032); an account not in it is unknown. */
  envs?: Record<string, EnvView>;
  /** Each kill file as last read; a clear names the one it showed. null or absent: not known, and no clear is sent. */
  kills?: KillsOnFile | null;
}

type Pending =
  | { kind: "kill"; state: 1 | 2 | 3 }
  | { kind: "disarm" }
  | { kind: "arm" }
  | { kind: "kill_clear" }
  | { kind: "close_delivery"; pickedId?: string };

const field = "border-border bg-background min-h-11 w-full rounded-md border px-3 text-sm";

export function ControlBar({ accounts, engines, deliveries = null, listsLate = false, listsAge = null, envs = {}, kills = null }: ControlBarProps) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [review, setReview] = useState(false);
  const [reviewedAt, setReviewedAt] = useState(0);
  const calls = useSyncExternalStore(subscribeControlOutcome, controlCallsNow, controlCallsNow);
  // The form's own clock for the one rule that depends on the time: an arming ends by 16:30 New York. It is the next
  // half minute, never the last one: what the form shows is then never more lenient than the exact time the review and
  // the sending ask again with, so neither can refuse an arming the form showed no problem for. Zero while the server
  // draws the page (the dialog is closed then).
  const formNow = useSyncExternalStore(subscribeEvery(1000), () => Math.ceil(Date.now() / 30_000) * 30_000, () => 0);
  // Each step-up code has its own field: one typed for clearing a kill is never found filled in when arming.
  const [form, setForm] = useState({ scope: "root", reason: "OWNER", account: "", hours: "", armCode: "", clearCode: "", trade: "", day: "", week: "", positions: "", gross: "", clearReason: "", lowerTo: "", deliveryRef: "", deliveryQty: "" });
  const [budgets, setBudgets] = useState<Record<string, string>>({});
  // The kill the clear dialog shows. It is taken once, when it is first shown for a scope, and does not follow later reads:
  // what is sent names what the owner looked at. A read that differs is said, and only the owner's press on "show this one" takes it.
  const [shown, setShown] = useState<{ scope: string; kill: KillOnFile } | null>(null);
  const killNow = kills?.[form.scope] ?? null;
  if (pending?.kind === "kill_clear" && killNow !== null && shown?.scope !== form.scope) setShown({ scope: form.scope, kill: killNow });
  const killShown = shown?.scope === form.scope ? shown.kill : null;
  // Read against the current list on every draw: an account that is no longer listed is no longer picked.
  const account = pickAccount(form.account, accounts);
  // D-032: the picked account's environment, from its current snapshots, by the strip badge's own function. Arming is
  // offered only on a current PAPER or LIVE: never unknown, never on a late snapshot, never on lists that are late.
  const envView = envGate(account ? (envs[account] ?? null) : null, listsLate);
  const envBlocks = !envView.armable;

  const open = (p: Pending) => {
    // Every kill and every clear opens on "every engine": where an earlier dialog was left is never carried over.
    setForm((f) => ({ ...f, scope: "root" }));
    setShown(null);
    setPending(p);
    setReview(false);
    dialog.current?.showModal();
  };
  // However the dialog goes (sent, Cancel, Escape): a one-time code is not kept past it, sent or not. Nor is the
  // account: the next arm or disarm starts with none picked, so an account is named only by a pick made for that call.
  const closed = () => {
    setPending(null);
    setReview(false);
    setForm((f) => ({ ...f, armCode: "", clearCode: "", account: "" }));
  };
  const close = () => {
    dialog.current?.close();
    closed();
  };
  const closeDelivery = (d: DeliveryItem) => {
    setForm((f) => ({ ...f, deliveryRef: d.id, deliveryQty: String(Math.abs(d.qty)) }));
    open({ kind: "close_delivery", pickedId: d.id });
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
  const armBody = (startMs: number) => ({
    account_ref: account,
    // What this dialog showed: the api refuses an arming whose env is not its own (ENV_MISMATCH).
    env: envView.env,
    budgets: engines.filter((e) => (budgets[e] ?? "") !== "").map((e) => ({ engine: e, usd: num(budgets[e] ?? "") })),
    per_trade_max_loss_usd: num(form.trade),
    per_day_max_loss_usd: num(form.day),
    per_week_max_loss_usd: num(form.week),
    max_positions: num(form.positions),
    max_gross_usd: num(form.gross),
    expires_at: armExpiry(startMs, num(form.hours)),
  });
  const armProblems = (nowMs: number): string[] => {
    const b = armBody(0);
    // When it would end, judged at `nowMs`: the form's own clock while it is typed, then the moment of the review, then of sending.
    const end = nowMs > 0 ? armEndProblem(nowMs, num(form.hours)) : null;
    return [...armProblemsOf({ ...b, account, hours: num(form.hours) }), ...(end ? [end] : [])];
  };

  const keyOf = (p: Pending) => controlKey(p.kind, p.kind === "kill" ? p.state : undefined, form.scope);
  const refusalOf = (p: Pending) => sendRefusal({ kind: p.kind, account, listed: accounts.length, scope: form.scope, engines, pickedId: p.kind === "close_delivery" ? p.pickedId : undefined, deliveries, listsLate });

  const send = async () => {
    if (!pending) return;
    // Never a call naming no account, and never a close picked from a list that is late or no longer holds it: asked
    // again here, against the lists as they are now.
    if (refusalOf(pending) !== null) return;
    if (pending.kind === "kill_clear" && clearRefusal(killShown, killNow) !== null) return;
    // Never an arming on an environment that is not known and current now (D-032).
    if (pending.kind === "arm" && envBlocks) return;
    // Never an arming the api would refuse for when it ends: the clock has moved since the review. Back to the form,
    // which says why.
    if (pending.kind === "arm" && armProblems(sentNow()).length > 0) {
      setReview(false);
      return;
    }
    const key = keyOf(pending);
    // At once, not at the next draw: this same call is on its way already. A kill is held back by nothing else.
    const scoped = pending.kind === "kill" || pending.kind === "kill_clear";
    if (!beginControlPost(key, controlLabel(pending.kind, pending.kind === "kill" ? pending.state : undefined, form.scope), { kind: pending.kind, ...(scoped ? { scope: form.scope } : {}) })) return;
    const action: string = pending.kind;
    let body: Record<string, unknown>;
    const headers: Record<string, string> = { ...CONTROL_CALL_HEADERS };
    if (pending.kind === "kill") {
      body = killBody(form.scope, pending.state, form.reason);
    } else if (pending.kind === "disarm") {
      body = { account_ref: account };
    } else if (pending.kind === "kill_clear") {
      const lower = { ...(form.lowerTo === "" ? {} : { lower_to: Number(form.lowerTo) }), seen: { state: killShown?.state ?? null, id: killShown?.id } };
      body = form.scope === "root" ? { scope: "root", reason_code: form.clearReason.trim(), ...lower } : { scope: "engine", engine: form.scope, reason_code: form.clearReason.trim(), ...lower };
      headers["x-qd-step-up"] = form.clearCode.trim();
    } else if (pending.kind === "close_delivery") {
      // Execution acts only on requests addressed to itself (gateway `close_deliveries`: engine "execution").
      body = { engine: "execution", symbol_ref: form.deliveryRef.trim(), qty: Number(form.deliveryQty) };
    } else {
      body = armBody(sentNow()); // the arming runs from the moment it is sent, not from the review
      headers["x-qd-step-up"] = form.armCode.trim();
    }
    // The dialog goes now, not when the answer comes: the kills are in reach while this call is out, and a dialog
    // opened meanwhile is never closed by this call's answer. The result line says the call is on its way.
    close();
    endControlPost(key, await postControl(action, headers, body));
    // Only once the console answers: a refresh that cannot reach it would load the page anew into the browser's error
    // page (client/reach.ts). The header's live link draws the page when the console is back.
    void askConsole().then((ok) => (ok ? router.refresh() : undefined));
  };

  const problems = pending?.kind === "arm" ? armProblems(formNow) : [];
  const refusal = pending ? refusalOf(pending) : null;
  const clearBlock = pending?.kind === "kill_clear" ? clearRefusal(killShown, killNow) : null;
  const noAccount = refusal === "no_account";
  const pickOne = refusal === "pick_account";
  // The engine picked for a kill or a clear is no longer in the list: it is shown as that, never as "every engine".
  const goneScope = refusal === "gone_scope";
  const scopeOptions = (
    <>
      <option value="root">Every engine (root kill)</option>
      {engines.map((e) => (
        <option key={e} value={e}>{e.replaceAll("_", " ")} only</option>
      ))}
      {goneScope ? <option value={form.scope} disabled>{form.scope.replaceAll("_", " ")} (no longer listed)</option> : null}
    </>
  );
  const goneScopeLine = goneScope ? (
    <p className="text-bad text-sm" data-testid="gone-scope">
      {form.scope.replaceAll("_", " ")} is no longer in the list of engines, so nothing is sent for it from here. Pick where this applies again; &quot;Every engine&quot; can always be picked.
    </p>
  ) : null;
  // This same call is on its way (for a kill: this level on this scope; for the others: one of them).
  const out = pending !== null && isSending(calls, keyOf(pending));
  // A close started from a row of the list is not sent once that list is late, or no longer holds the row.
  const lateRow = refusal === "late_row";
  const goneRow = refusal === "gone_row";
  const title =
    pending?.kind === "kill"
      ? `Kill state ${pending.state}: ${KILL_WORDS[pending.state]}`
      : pending?.kind === "disarm"
        ? "Disarm"
        : pending?.kind === "kill_clear"
          ? "Clear a kill"
          : pending?.kind === "close_delivery"
            ? "Close a delivered position"
            : "Arm trading";

  return (
    <section aria-labelledby="controls-h" className="border-border bg-card rounded-card space-y-3 border p-4">
      <h2 id="controls-h" className="text-base font-semibold">
        Owner controls
      </h2>
      {/* Grouped by what they do, stopping first. Arm is a plain outline button: the control that starts risk is never
          the one the eye lands on. */}
      <div className="grid gap-3 lg:grid-cols-[2fr_1fr_1fr]">
        <div role="group" aria-labelledby="ctl-stop-h" data-testid="controls-stop" className="border-bad/40 bg-bad-bg/40 rounded-card border p-3">
          <p id="ctl-stop-h" className="text-bad mb-2 text-xs font-semibold">Stop trading</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" onClick={() => open({ kind: "kill", state: 1 })}>Kill 1 · no entries…</Button>
            <Button variant="danger" onClick={() => open({ kind: "kill", state: 2 })}>Kill 2 · cancel orders…</Button>
            <Button variant="danger" onClick={() => open({ kind: "kill", state: 3 })}>Kill 3 · flatten…</Button>
            <Button variant="outline" onClick={() => open({ kind: "disarm" })}>Disarm…</Button>
          </div>
        </div>
        <div role="group" aria-labelledby="ctl-start-h" data-testid="controls-start" className="border-border rounded-card border p-3">
          <p id="ctl-start-h" className="text-muted-foreground mb-2 text-xs font-semibold">Allow trading</p>
          <Button variant="outline" onClick={() => open({ kind: "arm" })}>Arm…</Button>
        </div>
        <div role="group" aria-labelledby="ctl-after-h" data-testid="controls-after" className="border-border rounded-card border p-3">
          <p id="ctl-after-h" className="text-muted-foreground mb-2 text-xs font-semibold">After a stop</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => open({ kind: "kill_clear" })}>Clear kill…</Button>
            <Button variant="outline" onClick={() => open({ kind: "close_delivery" })}>Close delivery…</Button>
          </div>
        </div>
      </div>
      {listsLate ? (
        <p role="status" data-testid="lists-late" className="border-warn bg-warn-bg text-warn rounded-md border p-2 text-sm">
          <strong>These lists are late.</strong> The accounts, engines and deliveries offered here were last read {listsAge ?? "a while ago"} and have not been confirmed since, so they may have changed. Every kill still works now: it needs none of them.
        </p>
      ) : null}
      {deliveries === null ? null : (
        <div data-testid="deliveries">
          <h3 className="text-sm font-medium">Delivered shares (exercise or assignment)</h3>
          {deliveries.length === 0 ? (
            <p className="text-muted-foreground text-sm">None recorded by execution.</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {deliveries.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="delivery-row">
                  <code className="text-xs">{x.id}</code>
                  <span className="tabular-nums">{x.qty < 0 ? `short ${Math.abs(x.qty)}` : x.qty} shares</span>
                  <span className="text-muted-foreground">{x.kind ?? "kind not said"}, {x.date}</span>
                  {x.closed ? (
                    <Badge tone="neutral">Closed</Badge>
                  ) : x.qty < 0 ? (
                    <Badge tone="bad">Short: the owner closes it at the broker</Badge>
                  ) : (
                    <>
                      <Button variant="outline" onClick={() => closeDelivery(x)} aria-label={`Close delivery ${x.id}`} disabled={listsLate}>Close…</Button>
                      {listsLate ? <span className="text-warn text-xs font-semibold">off: this list is late</span> : null}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div role="status" aria-live="polite" data-testid="control-result" className="space-y-1">
        {calls.map((c) => (
          <p key={c.key} className="flex flex-wrap items-center gap-2 text-sm" data-call={c.key} data-sending={c.sending ? "" : undefined}>
            {c.outcome ? (
              <>
                <Badge tone={c.outcome.tone}>{c.outcome.headline}</Badge>
                <span>
                  {c.label}: {c.outcome.detail}
                </span>
              </>
            ) : (
              <>
                <Badge tone="warn" unknown>
                  Sending: {c.label}
                </Badge>
                <span>Sent, no answer yet. Its answer will show here. Every kill can still be sent.</span>
              </>
            )}
            {c.clearRace ? (
              <span className="text-warn basis-full font-semibold" data-testid="clear-race">
                {CLEAR_RACE_WORDS}
              </span>
            ) : null}
            {isKept(c) ? (
              <Button variant="outline" onClick={() => dismissControlCall(c.key)} aria-label={`Dismiss: ${c.label}`}>
                Dismiss
              </Button>
            ) : null}
          </p>
        ))}
      </div>

      <dialog ref={dialog} aria-labelledby="control-dialog-h" onClose={closed} className="bg-card text-foreground border-border m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border p-4 backdrop:bg-black/50">
        {pending ? (
          <form
            method="dialog"
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (pending.kind === "arm" && !review) {
                const at = sentNow();
                if (armProblems(at).length === 0 && !envBlocks) {
                  setReviewedAt(at);
                  setReview(true);
                }
                return;
              }
              void send();
            }}
          >
            <h3 id="control-dialog-h" className="text-base font-semibold">
              {title}
            </h3>
            {pending.kind === "kill_clear" ? (
              <>
                <label className="block text-sm">
                  Clear the kill on
                  <select className={field} value={form.scope} onChange={set("scope")}>
                    {scopeOptions}
                  </select>
                </label>
                {goneScopeLine}
                {killShown ? <p className="text-sm" data-testid="clear-shown">{killOnFileWords(killShown)}</p> : null}
                {clearBlock === "not_known" ? (
                  <p className="text-bad text-sm" data-testid="clear-not-known">
                    Which kill is set here is not known, so nothing can be cleared from here now. It opens when the kill is read. On the host: sudo qd-kill clear.
                  </p>
                ) : null}
                {clearBlock === "changed" && killNow ? (
                  <div className="text-bad space-y-2 text-sm" role="alert" data-testid="clear-changed">
                    <p>This has changed since you opened it, so nothing is sent. Now: {killOnFileWords(killNow)}</p>
                    <Button type="button" variant="outline" onClick={() => setShown({ scope: form.scope, kill: killNow })}>I have read it: show this one</Button>
                  </div>
                ) : null}
                <label className="block text-sm">
                  Reason code (required: why it is safe to clear)
                  <input className={field} value={form.clearReason} onChange={set("clearReason")} pattern="[A-Z0-9_]{2,32}" required />
                </label>
                <label className="block text-sm">
                  Clear it, or lower it
                  <select className={field} value={form.lowerTo} onChange={set("lowerTo")}>
                    <option value="">Clear it completely</option>
                    <option value="1">Lower it to kill 1 (no entries)</option>
                    <option value="2">Lower it to kill 2 (cancel orders)</option>
                  </select>
                </label>
                <label className="block text-sm">
                  One-time step-up code (from the owner&apos;s authenticator)
                  <input className={field} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={form.clearCode} onChange={set("clearCode")} required />
                </label>
                <p className="text-muted-foreground text-sm">Clearing a root kill lets every engine enter again while it is armed. A kill an engine set itself may be set again on its next poll if the cause remains.</p>
                <p className="text-muted-foreground text-sm" data-testid="clear-held-note">An engine shown as &ldquo;Entries held&rdquo; has no kill to clear: execution holds it by itself, and clearing changes nothing. It lifts when the engine&apos;s heartbeats resume or the market halt ends.</p>
              </>
            ) : null}
            {pending.kind === "close_delivery" ? (
              <>
                <label className="block text-sm">
                  Delivery id (dlv-YYYYMMDD-NNNN, never a symbol)
                  <input className={field} value={form.deliveryRef} onChange={set("deliveryRef")} pattern="[A-Za-z0-9._:\-]{1,64}" required readOnly={pending.pickedId !== undefined} />
                </label>
                <label className="block text-sm">
                  Quantity to close
                  <input className={field} inputMode="decimal" value={form.deliveryQty} onChange={set("deliveryQty")} pattern="[0-9]+(\.[0-9]+)?" required />
                </label>
                {lateRow ? (
                  <p className="text-bad text-sm" data-testid="late-row">
                    The list this delivery was picked from is late, so it is not sent from here: the delivery may be closed already. Cancel, and when the list is current again pick it there; or use &quot;Close delivery…&quot; and type the id yourself.
                  </p>
                ) : null}
                {goneRow ? (
                  <p className="text-bad text-sm" data-testid="gone-row">
                    This delivery is no longer in the list as an open, long delivery: the list was read again and it may be closed already. So it is not sent from here. Cancel and look at the list; or use &quot;Close delivery…&quot; and type the id yourself.
                  </p>
                ) : null}
                <p className="text-muted-foreground text-sm">An exercise or assignment left shares in the account. This asks execution to close them; it is audited and is the whole effect of this call. The ids come from execution&apos;s snapshot (the list above); execution closes only a long delivery that is still open, with a collared limit while the stock trades.</p>
              </>
            ) : null}
            {pending.kind === "kill" ? (
              <>
                <label className="block text-sm">
                  Applies to
                  <select className={field} value={form.scope} onChange={set("scope")}>
                    {scopeOptions}
                  </select>
                </label>
                {goneScopeLine}
                <label className="block text-sm">
                  Reason code
                  <input className={field} value={form.reason} onChange={set("reason")} pattern="[A-Z0-9_]{2,32}" required />
                </label>
                <p className="text-muted-foreground text-sm">
                  {KILL_EFFECT[pending.state]}
                </p>
              </>
            ) : null}
            {pending.kind === "disarm" || pending.kind === "arm" ? (
              <label className="block text-sm">
                Account
                <select className={field} value={account} onChange={set("account")} required>
                  <option value="">Pick the account</option>
                  {accounts.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
                {noAccount ? (
                  <span className="text-bad mt-1 block" data-testid="no-account">
                    The account list is not in: it is still being read, or it could not be read. So there is no account to name. A kill needs no account and works now; this opens again when the list is in.
                  </span>
                ) : null}
                {pickOne ? (
                  <span className="text-bad mt-1 block" data-testid="pick-account">
                    No account is picked, and none is picked for you. Pick the account this call names; nothing is sent until then.
                  </span>
                ) : null}
              </label>
            ) : null}
            {pending.kind === "arm" && account !== "" ? (
              envBlocks ? (
                <p className="text-bad text-sm" data-testid="arm-env-unknown">
                  {envWords(envView.env, envView.late)}: {envView.env === "unknown" ? "no current snapshot of this account names its environment, or two of its snapshots disagree" : "the snapshot that names this account's environment, or this page's last draw, is late"}, so arming is not offered. It opens when a current snapshot says paper or live. Every kill can be sent now.
                </p>
              ) : (
                <p className="text-sm" data-testid="arm-env">
                  Environment of {account}: <strong>{envWords(envView.env, false)}</strong>
                </p>
              )
            ) : null}
            {pending.kind === "arm" && !review ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Dollar limits (no defaults: type each one)</legend>
                {engines.map((e) => (
                  <label key={e} className="block text-sm">
                    Budget, {e.replaceAll("_", " ")} (US$)
                    <input className={field} inputMode="decimal" value={budgets[e] ?? ""} onChange={(ev) => setBudgets({ ...budgets, [e]: ev.target.value })} />
                  </label>
                ))}
                <label className="block text-sm">Most it may lose on one trade (US$)<input className={field} inputMode="decimal" value={form.trade} onChange={set("trade")} /></label>
                <label className="block text-sm">Most it may lose in a day (US$)<input className={field} inputMode="decimal" value={form.day} onChange={set("day")} /></label>
                <label className="block text-sm">Most it may lose in a week (US$)<input className={field} inputMode="decimal" value={form.week} onChange={set("week")} /></label>
                <label className="block text-sm">Most positions at once<input className={field} inputMode="numeric" value={form.positions} onChange={set("positions")} /></label>
                <label className="block text-sm">Most gross exposure (US$)<input className={field} inputMode="decimal" value={form.gross} onChange={set("gross")} /></label>
                <label className="block text-sm">Armed for (hours)<input className={field} inputMode="decimal" value={form.hours} onChange={set("hours")} aria-describedby="arm-length-hint" /></label>
                <p id="arm-length-hint" className="text-muted-foreground text-xs" data-testid="arm-length-hint">{formNow > 0 ? armLengthHint(formNow) : "An arming must end by 16:30 New York on the day it is made."}</p>
                {/* A figure the api would refuse (ARM_ZERO_LIMIT) is said as soon as it is typed; the rest once the length is given. */}
                {problems.length > 0 && (form.hours !== "" || problems.some((p) => p.includes("ARM_ZERO_LIMIT"))) ? (
                  <ul className="text-bad list-disc pl-5 text-sm" data-testid="arm-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
                ) : null}
              </fieldset>
            ) : null}
            {pending.kind === "arm" && review ? <ArmReview body={armBody(reviewedAt)} /> : null}
            {pending.kind === "arm" && review ? (
              <label className="block text-sm">
                One-time step-up code (from the owner&apos;s authenticator)
                <input className={field} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={form.armCode} onChange={set("armCode")} required />
              </label>
            ) : null}
            {out ? (
              <p className="text-warn text-sm" data-testid="call-out">
                {pending.kind === "kill"
                  ? "This same kill is on its way and has no answer yet, so it is not sent a second time. Its answer will show on the page. A kill of another level, or on another scope, can be sent now."
                  : "Another call is on its way and has no answer yet, so this one is not sent now. It can be sent when that answer is in. Every kill can be sent now."}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>Cancel</Button>
              {pending.kind === "arm" && review ? <Button type="button" variant="outline" onClick={() => setReview(false)}>Back</Button> : null}
              <Button type="submit" variant={pending.kind === "kill" || pending.kind === "close_delivery" ? "danger" : "default"} disabled={out || refusal !== null || clearBlock !== null || (pending.kind === "arm" && envBlocks)}>
                {pending.kind === "kill" ? `Set kill ${pending.state}` : pending.kind === "disarm" ? "Disarm" : pending.kind === "kill_clear" ? "Clear the kill" : pending.kind === "close_delivery" ? "Close it" : review ? "Arm with these limits" : "Review"}
              </Button>
            </div>
          </form>
        ) : null}
      </dialog>
    </section>
  );
}

interface ArmBody {
  account_ref: string;
  env: "live" | "paper" | "unknown";
  budgets: { engine: string; usd: number }[];
  per_trade_max_loss_usd: number;
  per_day_max_loss_usd: number;
  per_week_max_loss_usd: number;
  max_positions: number;
  max_gross_usd: number;
  expires_at: string;
}

function ArmReview({ body }: { body: ArmBody }) {
  const total = body.budgets.reduce((a, b) => a + b.usd, 0);
  return (
    <div className="bg-muted space-y-1 rounded-md p-3 text-sm" data-testid="arm-review">
      {body.env === "paper" ? (
        <p className="font-medium">
          You are arming <strong>PAPER</strong> trading on {body.account_ref}: the broker&apos;s paper account. Treat every figure as real money.
        </p>
      ) : (
        <p className="font-medium">You are arming real-money trading on {body.account_ref}:</p>
      )}
      <ul className="list-disc pl-5">
        {body.budgets.map((b) => (
          <li key={b.engine}>Budget, {b.engine.replaceAll("_", " ")}: {usd(b.usd)}</li>
        ))}
        <li>Total budgets: {usd(total)}</li>
        <li>Most lost on one trade: {usd(body.per_trade_max_loss_usd)}</li>
        <li>Most lost in a day: {usd(body.per_day_max_loss_usd)}</li>
        <li>Most lost in a week: {usd(body.per_week_max_loss_usd)}</li>
        <li>Most gross exposure: {usd(body.max_gross_usd)}</li>
        <li>Most positions: {body.max_positions}</li>
        <li>Ends about <time dateTime={body.expires_at} title={body.expires_at}>{nyStamp(body.expires_at)}</time> (counted from the moment you confirm)</li>
      </ul>
    </div>
  );
}
