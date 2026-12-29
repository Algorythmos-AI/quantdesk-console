"use client";

import { OctagonX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CLEAR_RACE_WORDS, CONTROL_CALL_HEADERS, type ControlCall, controlKey, controlLabel, isKept, isSending, KILL_EFFECT, KILL_WORDS, killBody, postControl, sendRefusal } from "@/lib/control-form";
import { controlListsNow, subscribeControlLists } from "./control-bar-host";
import { beginControlPost, controlBarOnPage, controlCallsNow, dismissControlCall, endControlPost, subscribeControlOutcome } from "./control-outcome";
import { NOT_CURRENT_AFTER_S, olderThan, useOlderThan } from "./currency";
import { askConsole } from "./reach";

const field = "border-border bg-background min-h-11 w-full rounded-md border px-3 text-sm";
const LEVELS = [1, 2, 3] as const;
const NO_ENGINES: readonly string[] = [];

/**
 * Stop, from the top of every page: the kills only, and nothing that opens risk or needs a list. A kill needs no
 * account and no read, so this is drawn by the frame at once, before any read answers, and is sent while a read is
 * slow, has failed, or the api is down. It sends to the same `/api/control/kill` the owner controls use, with the same
 * body and confirm step, and puts its call on the same lines (control-outcome.ts): a kill sent from here is answered
 * here and in the page's own controls, and the very same kill is never sent twice at once from either.
 *
 * No level is picked for the owner: kill 1, 2 and 3 do very different things, so the dialog opens with none chosen.
 * Where it applies opens on "every engine", never where an earlier dialog was left.
 */
export function StopControl() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<1 | 2 | 3 | null>(null);
  const [scope, setScope] = useState("root");
  const [reason, setReason] = useState("OWNER");
  const calls = useSyncExternalStore(subscribeControlOutcome, controlCallsNow, controlCallsNow);
  // The engines as listed for the owner controls now, the same list and the same rule as theirs: what is sent is what
  // the dialog shows, so an engine that leaves the list while the dialog is open is no longer sent (`sendRefusal`).
  // Only a list a read has confirmed, and recently (`NOT_CURRENT_AFTER_S`, as the owner controls count it), offers
  // engines: a page with no owner controls reads no list, so one carried over from an earlier page goes out of date
  // there. Until then only "every engine" is offered; a kill on every engine needs no list.
  const listed = useSyncExternalStore(subscribeControlLists, controlListsNow, controlListsNow);
  const listOld = useOlderThan(listed.stamp, NOT_CURRENT_AFTER_S);
  const confirmed = listed.stamp !== null && !listOld;
  const engines = confirmed ? listed.lists.engines : NO_ENGINES;
  const goneScope = sendRefusal({ kind: "kill", account: "", listed: 0, scope, engines, deliveries: null, listsLate: false }) === "gone_scope";
  const out = level !== null && isSending(calls, controlKey("kill", level, scope));

  const show = () => {
    setLevel(null);
    setScope("root");
    setReason("OWNER");
    setOpen(true);
    dialog.current?.showModal();
  };
  const close = () => {
    dialog.current?.close();
    setOpen(false);
  };

  const send = async () => {
    if (level === null) return;
    // Asked again here, against the list as it is now.
    const now = controlListsNow();
    const current = now.stamp !== null && !olderThan(now.stamp, NOT_CURRENT_AFTER_S);
    if (sendRefusal({ kind: "kill", account: "", listed: 0, scope, engines: current ? now.lists.engines : NO_ENGINES, deliveries: null, listsLate: false }) === "gone_scope") return;
    const key = controlKey("kill", level, scope);
    // At once, not at the next draw: two confirms in one moment are one kill. A kill waits for nothing else.
    if (!beginControlPost(key, controlLabel("kill", level, scope), { kind: "kill", scope })) return;
    const body = killBody(scope, level, reason);
    // The dialog goes now, not when the answer comes: the answer is said on its line below the strip.
    close();
    endControlPost(key, await postControl("kill", { ...CONTROL_CALL_HEADERS }, body));
    void askConsole().then((ok) => (ok ? router.refresh() : undefined));
  };

  return (
    <>
      <Button variant="danger" className="shrink-0 px-3" aria-haspopup="dialog" data-testid="rail-stop" onClick={show}>
        <OctagonX aria-hidden className="size-4" strokeWidth={2.5} />
        Stop…
      </Button>
      <dialog ref={dialog} aria-labelledby="stop-dialog-h" onClose={() => setOpen(false)} data-testid="rail-stop-dialog" className="bg-card text-foreground border-border m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border p-4 backdrop:bg-black/50">
        {open ? (
          <form
            method="dialog"
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <h2 id="stop-dialog-h" className="text-base font-semibold">
              Stop trading
            </h2>
            <p className="text-muted-foreground text-sm">A kill needs no read: it is sent even when nothing on the page could be read. Arming, disarming and clearing a kill are on the Live page (Controls, Live).</p>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Which kill</legend>
              {LEVELS.map((n) => (
                <label key={n} className="border-border has-[:checked]:border-bad has-[:checked]:bg-bad-bg flex min-h-11 cursor-pointer items-start gap-2 rounded-md border p-2 text-sm">
                  <input type="radio" name="stop-level" value={n} checked={level === n} onChange={() => setLevel(n)} required className="mt-1" />
                  <span>
                    <strong>Kill {n} · {KILL_WORDS[n]}.</strong> <span className="text-muted-foreground">{KILL_EFFECT[n]}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="block text-sm">
              Applies to
              <select className={field} value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="root">Every engine (root kill)</option>
                {engines.map((e) => (
                  <option key={e} value={e}>
                    {e.replaceAll("_", " ")} only
                  </option>
                ))}
                {goneScope ? (
                  <option value={scope} disabled>
                    {scope.replaceAll("_", " ")} (no longer listed)
                  </option>
                ) : null}
              </select>
            </label>
            {!confirmed ? (
              <p className="text-muted-foreground text-sm" data-testid="rail-root-only">
                A kill on one engine only is offered while the list of engines is current; Live and Today read it. A kill on every engine needs no list.
              </p>
            ) : null}
            {goneScope ? (
              <p className="text-bad text-sm" data-testid="rail-gone-scope">
                {scope.replaceAll("_", " ")} is no longer in the list of engines, so nothing is sent for it from here. Pick where this applies again; &quot;Every engine&quot; can always be picked.
              </p>
            ) : null}
            <label className="block text-sm">
              Reason code
              <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} pattern="[A-Z0-9_]{2,32}" required />
            </label>
            {out ? (
              <p className="text-warn text-sm" data-testid="rail-stop-out">
                This same kill is on its way and has no answer yet, so it is not sent a second time. A kill of another level, or on another scope, can be sent now.
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={out || goneScope}>
                {level === null ? "Send the kill" : `Send kill ${level}`}
              </Button>
            </div>
          </form>
        ) : null}
      </dialog>
    </>
  );
}

/** A call the owner must still see: on its way, or answered with anything but done (`isKept`). */
const open_ = (c: ControlCall): boolean => c.sending || isKept(c);

function CallLine({ c, dismiss }: { c: ControlCall; dismiss: boolean }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm" data-call={c.key}>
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
          <span>Sent, no answer yet. Every kill can still be sent.</span>
        </>
      )}
      {c.clearRace ? <span className="text-warn basis-full font-semibold">{CLEAR_RACE_WORDS}</span> : null}
      {dismiss && isKept(c) ? (
        <Button variant="outline" onClick={() => dismissControlCall(c.key)} aria-label={`Dismiss: ${c.label}`}>
          Dismiss
        </Button>
      ) : null}
    </p>
  );
}

/**
 * The calls the owner must still see, inside the sticky strip on every page: a kill on its way, or one answered with
 * anything but done (not confirmed, refused, outcome unknown), stays in view wherever the page is scrolled and wherever
 * it was sent from. On a page with its own owner controls those say the same lines and carry Dismiss, and announce
 * them; here they are shown, not announced again.
 */
export function StopOutcomeOpen() {
  const calls = useSyncExternalStore(subscribeControlOutcome, controlCallsNow, controlCallsNow);
  const barShown = useSyncExternalStore(subscribeControlOutcome, controlBarOnPage, () => false);
  const open = calls.filter(open_);
  return (
    <div role={barShown ? undefined : "status"} aria-live={barShown ? undefined : "polite"} data-testid="rail-open" className={open.length === 0 ? "hidden" : "mx-auto max-w-6xl space-y-1 px-4 pb-2"}>
      {open.map((c) => (
        <CallLine key={c.key} c={c} dismiss={!barShown} />
      ))}
    </div>
  );
}

/**
 * A call answered done, said under the strip where it scrolls away with the page, so a done kill does not keep a
 * phone's screen. Only on a page with no owner controls of its own: where they are drawn, they say it.
 */
export function StopOutcomeDone() {
  const calls = useSyncExternalStore(subscribeControlOutcome, controlCallsNow, controlCallsNow);
  const barShown = useSyncExternalStore(subscribeControlOutcome, controlBarOnPage, () => false);
  const done = calls.filter((c) => !open_(c));
  if (barShown || done.length === 0) return null;
  return (
    <div role="status" aria-live="polite" data-testid="rail-done" className="border-border bg-card border-b">
      <div className="mx-auto max-w-6xl space-y-1 px-4 py-2">
        {done.map((c) => (
          <CallLine key={c.key} c={c} dismiss={false} />
        ))}
      </div>
    </div>
  );
}
