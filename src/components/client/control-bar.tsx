"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { armExpiry, pickAccount, sentNow } from "@/lib/control-form";
import { usd } from "@/lib/format";

/**
 * The owner's controls: kill 1/2/3, clear a kill (with the step-up code), disarm, arm, and close a delivered position. Every call goes to the console's own `/api/control/*`, which carries
 * the Access token the browser already has to the api. Nothing here decides anything: the api's answer, with the
 * audit entry it wrote (or the fact that it could not), is shown as it came. Arming has no default dollar figure: the
 * owner types every one, sees them again in the confirm step, and must give the one-time step-up code.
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
}

type Pending =
  | { kind: "kill"; state: 1 | 2 | 3 }
  | { kind: "disarm" }
  | { kind: "arm" }
  | { kind: "kill_clear" }
  | { kind: "close_delivery" };

interface Outcome {
  tone: "good" | "warn" | "bad";
  headline: string;
  detail: string;
}

const KILL_WORDS = { 1: "No entries", 2: "Cancel all working orders", 3: "Flatten everything" } as const;

function describe(action: string, status: number, body: unknown): Outcome {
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

const field = "border-border bg-background min-h-11 w-full rounded-md border px-3 text-sm";

export function ControlBar({ accounts, engines, deliveries = null }: ControlBarProps) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [review, setReview] = useState(false);
  const [reviewedAt, setReviewedAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [form, setForm] = useState({ scope: "root", reason: "OWNER", account: accounts[0] ?? "", hours: "", code: "", trade: "", day: "", week: "", positions: "", gross: "", clearReason: "", lowerTo: "", deliveryRef: "", deliveryQty: "" });
  const [budgets, setBudgets] = useState<Record<string, string>>({});
  // Read from the current list on every draw: the list may arrive, or change, after the bar first drew.
  const account = pickAccount(form.account, accounts);

  const open = (p: Pending) => {
    setPending(p);
    setReview(false);
    dialog.current?.showModal();
  };
  const close = () => {
    dialog.current?.close();
    setPending(null);
    setReview(false);
  };
  const closeDelivery = (d: DeliveryItem) => {
    setForm((f) => ({ ...f, deliveryRef: d.id, deliveryQty: String(Math.abs(d.qty)) }));
    open({ kind: "close_delivery" });
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
  const armBody = (startMs: number) => ({
    account_ref: account,
    budgets: engines.filter((e) => (budgets[e] ?? "") !== "").map((e) => ({ engine: e, usd: num(budgets[e] ?? "") })),
    per_trade_max_loss_usd: num(form.trade),
    per_day_max_loss_usd: num(form.day),
    per_week_max_loss_usd: num(form.week),
    max_positions: num(form.positions),
    max_gross_usd: num(form.gross),
    expires_at: armExpiry(startMs, num(form.hours)),
  });
  const armProblems = (): string[] => {
    const b = armBody(0);
    const out: string[] = [];
    if (!account) out.push("Pick an account.");
    if (b.budgets.length === 0 || b.budgets.some((x) => !Number.isFinite(x.usd) || x.usd < 0)) out.push("Give every engine you arm a budget in dollars.");
    for (const [k, v] of [["per trade", b.per_trade_max_loss_usd], ["per day", b.per_day_max_loss_usd], ["per week", b.per_week_max_loss_usd], ["gross", b.max_gross_usd]] as const) {
      if (!Number.isFinite(v) || v < 0) out.push(`Give the ${k} limit in dollars.`);
    }
    if (!Number.isInteger(b.max_positions) || b.max_positions < 0) out.push("Give the most positions as a whole number.");
    if (!Number.isFinite(num(form.hours)) || num(form.hours) <= 0 || num(form.hours) > 24) out.push("Give the arming length in hours (up to 24).");
    return out;
  };

  const send = async () => {
    if (!pending) return;
    if ((pending.kind === "disarm" || pending.kind === "arm") && account === "") return; // never a call naming no account
    setBusy(true);
    setOutcome(null);
    const action: string = pending.kind;
    let body: Record<string, unknown>;
    const headers: Record<string, string> = { "content-type": "application/json", "x-qd-console": "1" };
    if (pending.kind === "kill") {
      body = form.scope === "root" ? { scope: "root", state: pending.state, reason_code: form.reason } : { scope: "engine", engine: form.scope, state: pending.state, reason_code: form.reason };
    } else if (pending.kind === "disarm") {
      body = { account_ref: account };
    } else if (pending.kind === "kill_clear") {
      const lower = form.lowerTo === "" ? {} : { lower_to: Number(form.lowerTo) };
      body = form.scope === "root" ? { scope: "root", reason_code: form.clearReason.trim(), ...lower } : { scope: "engine", engine: form.scope, reason_code: form.clearReason.trim(), ...lower };
      headers["x-qd-step-up"] = form.code.trim();
    } else if (pending.kind === "close_delivery") {
      // Execution acts only on requests addressed to itself (gateway `close_deliveries`: engine "execution").
      body = { engine: "execution", symbol_ref: form.deliveryRef.trim(), qty: Number(form.deliveryQty) };
    } else {
      body = armBody(sentNow()); // the arming runs from the moment it is sent, not from the review
      headers["x-qd-step-up"] = form.code.trim();
    }
    try {
      const res = await fetch(`/api/control/${action}`, { method: "POST", headers, body: JSON.stringify(body), credentials: "same-origin" });
      const parsed: unknown = await res.json().catch(() => null);
      setOutcome(describe(action, res.status, parsed));
    } catch {
      setOutcome(describe(action, 502, null));
    } finally {
      setBusy(false);
      router.refresh();
      setForm((f) => ({ ...f, code: "" }));
      close();
    }
  };

  const problems = pending?.kind === "arm" ? armProblems() : [];
  const noAccount = (pending?.kind === "disarm" || pending?.kind === "arm") && account === "";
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
    <section aria-labelledby="controls-h" className="border-border bg-card space-y-3 rounded-lg border p-4">
      <h2 id="controls-h" className="text-base font-semibold">
        Owner controls
      </h2>
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" onClick={() => open({ kind: "kill", state: 1 })}>Kill 1 · no entries</Button>
        <Button variant="danger" onClick={() => open({ kind: "kill", state: 2 })}>Kill 2 · cancel orders</Button>
        <Button variant="danger" onClick={() => open({ kind: "kill", state: 3 })}>Kill 3 · flatten</Button>
        <Button variant="outline" onClick={() => open({ kind: "disarm" })}>Disarm</Button>
        <Button onClick={() => open({ kind: "arm" })}>Arm…</Button>
        <Button variant="outline" onClick={() => open({ kind: "kill_clear" })}>Clear kill…</Button>
        <Button variant="outline" onClick={() => open({ kind: "close_delivery" })}>Close delivery…</Button>
      </div>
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
                    <Button variant="outline" onClick={() => closeDelivery(x)} aria-label={`Close delivery ${x.id}`}>Close…</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div role="status" aria-live="polite" data-testid="control-result">
        {outcome ? (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={outcome.tone}>{outcome.headline}</Badge>
            <span>{outcome.detail}</span>
          </p>
        ) : null}
      </div>

      <dialog ref={dialog} aria-labelledby="control-dialog-h" onClose={() => setPending(null)} className="bg-card text-foreground border-border m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border p-4 backdrop:bg-black/50">
        {pending ? (
          <form
            method="dialog"
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (pending.kind === "arm" && !review) {
                if (armProblems().length === 0) {
                  setReviewedAt(sentNow());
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
                    <option value="root">Every engine (root kill)</option>
                    {engines.map((e) => (
                      <option key={e} value={e}>{e.replaceAll("_", " ")} only</option>
                    ))}
                  </select>
                </label>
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
                  <input className={field} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={form.code} onChange={set("code")} required />
                </label>
                <p className="text-muted-foreground text-sm">Clearing a root kill lets every engine enter again while it is armed. A kill an engine set itself may be set again on its next poll if the cause remains.</p>
              </>
            ) : null}
            {pending.kind === "close_delivery" ? (
              <>
                <label className="block text-sm">
                  Delivery id (dlv-YYYYMMDD-NNNN, never a symbol)
                  <input className={field} value={form.deliveryRef} onChange={set("deliveryRef")} pattern="[A-Za-z0-9._:\-]{1,64}" required />
                </label>
                <label className="block text-sm">
                  Quantity to close
                  <input className={field} inputMode="decimal" value={form.deliveryQty} onChange={set("deliveryQty")} pattern="[0-9]+(\.[0-9]+)?" required />
                </label>
                <p className="text-muted-foreground text-sm">An exercise or assignment left shares in the account. This asks execution to close them; it is audited and is the whole effect of this call. The ids come from execution&apos;s snapshot (the list above); execution closes only a long delivery that is still open, with a collared limit while the stock trades.</p>
              </>
            ) : null}
            {pending.kind === "kill" ? (
              <>
                <label className="block text-sm">
                  Applies to
                  <select className={field} value={form.scope} onChange={set("scope")}>
                    <option value="root">Every engine (root kill)</option>
                    {engines.map((e) => (
                      <option key={e} value={e}>{e.replaceAll("_", " ")} only</option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm">
                  Reason code
                  <input className={field} value={form.reason} onChange={set("reason")} pattern="[A-Z0-9_]{2,32}" required />
                </label>
                <p className="text-muted-foreground text-sm">
                  {pending.state === 3 ? "This cancels working orders and closes positions at collared limits." : pending.state === 2 ? "This cancels every working order. Positions stay and keep their stops." : "No new entries. Exits are still managed."}
                </p>
              </>
            ) : null}
            {pending.kind === "disarm" || pending.kind === "arm" ? (
              <label className="block text-sm">
                Account
                <select className={field} value={account} onChange={set("account")} required>
                  {accounts.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
                {noAccount ? (
                  <span className="text-bad mt-1 block" data-testid="no-account">
                    The account list is not in: it is still being read, or it could not be read. So there is no account to name. A kill needs no account and works now; this opens again when the list is in.
                  </span>
                ) : null}
              </label>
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
                <label className="block text-sm">Armed for (hours, up to 24)<input className={field} inputMode="decimal" value={form.hours} onChange={set("hours")} /></label>
                {problems.length > 0 && form.hours !== "" ? (
                  <ul className="text-bad list-disc pl-5 text-sm">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
                ) : null}
              </fieldset>
            ) : null}
            {pending.kind === "arm" && review ? <ArmReview body={armBody(reviewedAt)} /> : null}
            {pending.kind === "arm" && review ? (
              <label className="block text-sm">
                One-time step-up code (from the owner&apos;s authenticator)
                <input className={field} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={form.code} onChange={set("code")} required />
              </label>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>Cancel</Button>
              {pending.kind === "arm" && review ? <Button type="button" variant="outline" onClick={() => setReview(false)}>Back</Button> : null}
              <Button type="submit" variant={pending.kind === "kill" || pending.kind === "close_delivery" ? "danger" : "default"} disabled={busy || noAccount}>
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
      <p className="font-medium">You are arming real-money trading on {body.account_ref}:</p>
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
        <li>Ends about {body.expires_at} (counted from the moment you confirm)</li>
      </ul>
    </div>
  );
}
