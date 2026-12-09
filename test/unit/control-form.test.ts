import { afterEach, describe, expect, it, vi } from "vitest";
import {
  anySending,
  armExpiry,
  askBeforeLeaving,
  dismissCall,
  isKept,
  beginCall,
  CONTROL_CALL_HEADERS,
  CONTROL_CALL_TIMEOUT_MS,
  controlKey,
  controlLabel,
  describeOutcome,
  endCall,
  isSending,
  killBody,
  notSentOffline,
  unreachedOutcome,
  pickAccount,
  postControl,
  sendRefusal,
  type ControlCall,
} from "@/lib/control-form";

describe("the account a control call names", () => {
  it("keeps the chosen account while it is listed", () => {
    expect(pickAccount("b", ["a", "b"])).toBe("b");
  });
  it("picks none for the owner: not the first listed, and not the only one", () => {
    expect(pickAccount("", ["live-main"])).toBe("");
    expect(pickAccount("", ["a", "b"])).toBe("");
  });
  it("drops a choice the list no longer carries, and puts no other in its place", () => {
    expect(pickAccount("gone", ["a"])).toBe("");
  });
  it("names no account when none is known", () => {
    expect(pickAccount("", [])).toBe("");
    expect(pickAccount("a", [])).toBe("");
  });
});

describe("when an arming ends", () => {
  it("counts the hours from the moment it is sent", () => {
    expect(armExpiry(Date.UTC(2026, 0, 5, 14, 0, 0), 4)).toBe("2026-01-05T18:00:00.000Z");
    expect(armExpiry(Date.UTC(2026, 0, 5, 14, 0, 30), 0.5)).toBe("2026-01-05T14:30:30.000Z");
  });
  it("is empty when the hours are not a number", () => {
    expect(armExpiry(0, NaN)).toBe("");
  });
  it("is empty, and does not throw, for hours outside what an arming may last", () => {
    for (const hours of [0, -1, 24.01, 2.4e9, 1e300, Infinity]) expect(armExpiry(Date.UTC(2026, 0, 5), hours), String(hours)).toBe("");
    expect(armExpiry(Date.UTC(2026, 0, 5), 24)).toBe("2026-01-06T00:00:00.000Z");
  });
});

describe("what the control bar and the last-resort screen share", () => {
  it("a kill names the root file, or one engine's", () => {
    expect(killBody("root", 2, "OWNER")).toEqual({ scope: "root", state: 2, reason_code: "OWNER" });
    expect(killBody("options_clone", 3, "DAY_END")).toEqual({ scope: "engine", engine: "options_clone", state: 3, reason_code: "DAY_END" });
  });
  it("a kill's answer is said as audited, as not audited, as refused, or as not confirmed", () => {
    expect(describeOutcome("kill", 200, { record: { type: "kill" }, audit: { seq: 7 } })).toMatchObject({ tone: "good", headline: "Done and audited" });
    expect(describeOutcome("kill", 200, { record: { type: "kill" }, audit: null })).toMatchObject({ tone: "warn", headline: "Took effect, not audited" });
    expect(describeOutcome("kill", 403, { codes: ["BAD_ORIGIN"] })).toMatchObject({ tone: "bad", headline: "Refused", detail: "Nothing changed. Codes: BAD_ORIGIN." });
    expect(describeOutcome("kill", 502, null)).toMatchObject({ tone: "bad", headline: "Not confirmed" });
  });
  it("an answer that says the effect was applied is never 'refused': the kill file changed, the audit row was not written", () => {
    const body = { error: "FALLBACK_JOURNAL_MISSING", codes: ["FALLBACK_JOURNAL_MISSING", "EFFECT_APPLIED"] };
    for (const action of ["kill", "kill_clear"]) {
      const o = describeOutcome(action, 503, body);
      expect(o, action).toMatchObject({ tone: "warn", headline: "Took effect, not audited" });
      expect(o.detail).toMatch(/kill file was changed/);
      expect(o.detail).toMatch(/audit row was not written/);
      expect(o.detail).toContain("EFFECT_APPLIED");
      expect(`${o.headline} ${o.detail}`).not.toMatch(/Refused|Nothing changed/);
    }
    for (const action of ["arm", "disarm", "close_delivery"]) {
      const o = describeOutcome(action, 503, body);
      expect(o, action).toMatchObject({ tone: "warn", headline: "Took effect, not audited" });
      expect(`${o.headline} ${o.detail}`).not.toMatch(/Refused|Nothing changed/);
    }
    // Whatever the status, the api's own word that the effect was applied wins.
    expect(describeOutcome("kill", 409, { codes: ["EFFECT_APPLIED"] }).headline).toBe("Took effect, not audited");
  });
  it("a server error, or an edge error, after which the effect may be there is outcome unknown, never 'nothing changed'", () => {
    for (const action of ["kill", "kill_clear", "arm", "disarm", "close_delivery"]) {
      for (const [status, body] of [[500, { error: "INTERNAL" }], [503, { codes: ["AUDIT_UNAVAILABLE"] }], [504, null], [520, null], [522, null], [524, "<html>"], [599, null]] as const) {
        const o = describeOutcome(action, status, body);
        expect(o, `${action} ${status}`).toMatchObject({ tone: "warn", headline: "Outcome unknown" });
        expect(o.detail).toMatch(/armed and kill line.*audit log/);
        expect(`${o.headline} ${o.detail}`).not.toMatch(/Refused|Nothing changed/);
      }
    }
    expect(describeOutcome("kill", 500, { error: "INTERNAL" }).detail).toContain("INTERNAL");
    expect(describeOutcome("kill", 520, null).detail).toContain("HTTP_520");
    // An answer that is neither a success nor a refusal by the api is not known either.
    expect(describeOutcome("kill", 302, null).headline).toBe("Outcome unknown");
  });
  it("a success status is the api's success only with the api's record in it: anything else is outcome unknown", () => {
    const notTheApis: unknown[] = [null, "<html>Just a moment…</html>", "", [], {}, { audit: { seq: 7 } }, { record: null, audit: { seq: 7 } }, { record: "kill" }, { ok: true }];
    for (const action of ["kill", "kill_clear", "arm", "disarm", "close_delivery"]) {
      for (const body of notTheApis) {
        const o = describeOutcome(action, 200, body);
        expect(o, `${action} ${JSON.stringify(body)}`).toMatchObject({ tone: "warn", headline: "Outcome unknown" });
        expect(`${o.headline} ${o.detail}`).not.toMatch(/Took effect|Armed|Disarmed|Done|kill file was written|Close asked/);
      }
      expect(describeOutcome(action, 204, null).headline).toBe("Outcome unknown");
    }
    expect(describeOutcome("arm", 200, { record: { type: "arm" }, audit: { seq: 3 } }).headline).toBe("Armed and audited");
    expect(describeOutcome("arm", 200, { record: { type: "arm" } }).headline).toBe("Armed, not audited");
  });
  it("the api reached but silent is said as no answer from the api; not reached is said as that", () => {
    const silent = describeOutcome("kill", 504, { error: "API_NO_ANSWER", codes: ["API_NO_ANSWER"] });
    expect(silent).toMatchObject({ tone: "bad", headline: "Not confirmed" });
    expect(silent.detail).toMatch(/^No answer from the api/);
    expect(silent.detail).toMatch(/may have taken effect/);
    expect(silent.detail).not.toMatch(/could not be reached/);
    expect(describeOutcome("kill", 502, { error: "API_UNREACHABLE", codes: ["API_UNREACHABLE"] }).detail).toMatch(/could not be reached/);
  });
  it("only a 4xx is a refusal: nothing changed, with the api's codes", () => {
    for (const action of ["kill", "kill_clear", "arm", "disarm", "close_delivery"]) {
      expect(describeOutcome(action, 409, { codes: ["ALREADY_ARMED"] }), action).toMatchObject({ tone: "bad", headline: "Refused", detail: "Nothing changed. Codes: ALREADY_ARMED." });
    }
    expect(describeOutcome("kill_clear", 401, { error: "STEP_UP_INVALID" }).detail).toBe("Nothing changed. Codes: STEP_UP_INVALID.");
    expect(describeOutcome("kill", 422, null).detail).toBe("Nothing changed. Codes: HTTP_422.");
  });
  it("the calls carry the console's own mark and nothing else", () => {
    expect(CONTROL_CALL_HEADERS).toEqual({ "content-type": "application/json", "x-qd-console": "1" });
  });
});

describe("whether a control call may be sent at all", () => {
  const open = { id: "dlv-20261201-0001", qty: 100, closed: false };
  const base = { account: "live-main", listed: 1, deliveries: [open], listsLate: false };
  const engines = ["gap_hunter", "options_clone"];

  it("a kill or a clear on every engine is never refused, whatever the engines list holds", () => {
    for (const kind of ["kill", "kill_clear"]) for (const list of [engines, []]) expect(sendRefusal({ ...base, kind, scope: "root", engines: list })).toBeNull();
  });
  it("a kill or a clear on one engine is sent only while the list the dialog shows holds that engine", () => {
    for (const kind of ["kill", "kill_clear"]) {
      expect(sendRefusal({ ...base, kind, scope: "gap_hunter", engines })).toBeNull();
      expect(sendRefusal({ ...base, kind, scope: "gap_hunter", engines: ["options_clone"] }), kind).toBe("gone_scope");
      expect(sendRefusal({ ...base, kind, scope: "gap_hunter", engines: [] }), kind).toBe("gone_scope");
    }
    // The scope is no part of any other call.
    expect(sendRefusal({ ...base, kind: "disarm", scope: "gap_hunter", engines: [] })).toBeNull();
  });

  it("a kill is never refused: no account, no list, a late list", () => {
    expect(sendRefusal({ kind: "kill", account: "", listed: 0, deliveries: null, listsLate: true })).toBeNull();
    expect(sendRefusal({ kind: "kill_clear", account: "", listed: 0, deliveries: null, listsLate: true })).toBeNull();
  });
  it("an arm or a disarm with no account list is refused: there is none to name", () => {
    expect(sendRefusal({ ...base, kind: "arm", account: "", listed: 0 })).toBe("no_account");
    expect(sendRefusal({ ...base, kind: "disarm", account: "", listed: 0 })).toBe("no_account");
  });
  it("an arm or a disarm with a list and no pick is refused, and that is said apart from a missing list", () => {
    expect(sendRefusal({ ...base, kind: "arm", account: "" })).toBe("pick_account");
    expect(sendRefusal({ ...base, kind: "disarm", account: "", listed: 2 })).toBe("pick_account");
    expect(sendRefusal({ ...base, kind: "disarm" })).toBeNull();
  });
  it("a close picked from a row is refused once the list is late", () => {
    expect(sendRefusal({ ...base, kind: "close_delivery", pickedId: open.id, listsLate: true })).toBe("late_row");
  });
  it("a close picked from a row is refused once that delivery is not in the list, is closed there, or is short there", () => {
    const picked = { ...base, kind: "close_delivery", pickedId: open.id };
    expect(sendRefusal(picked)).toBeNull();
    expect(sendRefusal({ ...picked, deliveries: [] })).toBe("gone_row");
    expect(sendRefusal({ ...picked, deliveries: null })).toBe("gone_row");
    expect(sendRefusal({ ...picked, deliveries: [{ ...open, id: "dlv-20261201-0002" }] })).toBe("gone_row");
    expect(sendRefusal({ ...picked, deliveries: [{ ...open, closed: true }] })).toBe("gone_row");
    expect(sendRefusal({ ...picked, deliveries: [{ ...open, qty: -100 }] })).toBe("gone_row");
  });
  it("a late list is said before a missing row: nothing is known of the row then", () => {
    expect(sendRefusal({ ...base, kind: "close_delivery", pickedId: open.id, deliveries: [], listsLate: true })).toBe("late_row");
  });
  it("a close whose id the owner typed is not held to the list", () => {
    expect(sendRefusal({ ...base, kind: "close_delivery", deliveries: null, listsLate: true })).toBeNull();
  });
});

describe("control calls on their way, and their answers", () => {
  const done = { tone: "good" as const, headline: "Done and audited", detail: "Recorded in the audit log as entry 7." };
  const begun = (calls: readonly ControlCall[], key: string) => beginCall(calls, key, key);

  it("a kill's key is its level and its scope; every other call shares one", () => {
    expect(controlKey("kill", 3, "root")).toBe("kill:3:root");
    expect(controlKey("kill", 3, "options_clone")).toBe("kill:3:options_clone");
    expect(controlKey("kill", 1, "root")).not.toBe(controlKey("kill", 2, "root"));
    for (const kind of ["arm", "disarm", "kill_clear", "close_delivery"]) expect(controlKey(kind, undefined, "root")).toBe("other");
  });
  it("a kill is begun while a disarm, an arm or a clear is on its way", () => {
    const out = begun([], controlKey("disarm"))!;
    for (const level of [1, 2, 3]) expect(begun(out, controlKey("kill", level, "root")), `kill ${level}`).not.toBeNull();
    const both = begun(out, controlKey("kill", 3, "root"))!;
    expect(both.map((c) => [c.key, c.sending])).toEqual([["other", true], ["kill:3:root", true]]);
  });
  it("a kill is begun while a kill of another level, or of another scope, is on its way", () => {
    const out = begun([], controlKey("kill", 1, "root"))!;
    expect(begun(out, controlKey("kill", 3, "root"))).not.toBeNull();
    expect(begun(out, controlKey("kill", 1, "gap_hunter"))).not.toBeNull();
  });
  it("the very same kill is not begun twice at once, and is again once its answer is in", () => {
    const key = controlKey("kill", 2, "root");
    const out = begun([], key)!;
    expect(begun(out, key)).toBeNull();
    expect(begun(endCall(out, key, done), key)).not.toBeNull();
  });
  it("of the other calls one is out at a time", () => {
    const out = begun([], controlKey("arm"))!;
    expect(begun(out, controlKey("disarm"))).toBeNull();
    expect(begun(out, controlKey("kill_clear"))).toBeNull();
  });
  it("an answer goes on the line of its own call and leaves a call still out as it is", () => {
    const out = begun(begun([], "other")!, "kill:3:root")!;
    const killed = endCall(out, "kill:3:root", done);
    expect(killed).toEqual([
      { key: "other", label: "other", sending: true, outcome: null },
      { key: "kill:3:root", label: "kill:3:root", sending: false, outcome: done },
    ]);
    expect(anySending(killed)).toBe(true);
    expect(isSending(killed, "kill:3:root")).toBe(false);
    const all = endCall(killed, "other", { ...done, headline: "Disarmed and audited" });
    expect(all.map((c) => c.outcome?.headline)).toEqual(["Disarmed and audited", "Done and audited"]);
    expect(anySending(all)).toBe(false);
  });
  it("a new call replaces the answers already in that were good, and never a call still out", () => {
    const out = begun(endCall(begun(begun([], "other")!, "kill:3:root")!, "kill:3:root", done), "kill:1:root")!;
    expect(out.map((c) => c.key)).toEqual(["other", "kill:1:root"]);
  });
  it("a kill's answer that is not good stays through later calls, until that same kill is sent again", () => {
    const unknown = { tone: "warn" as const, headline: "Outcome unknown", detail: "x" };
    for (const bad of [unknown, { ...unknown, tone: "bad" as const, headline: "Not confirmed" }]) {
      let calls = endCall(begun([], "kill:3:root")!, "kill:3:root", bad);
      calls = begun(calls, "other")!;
      calls = endCall(calls, "other", done);
      calls = begun(calls, "kill:1:root")!;
      expect(calls.map((c) => [c.key, c.outcome?.headline ?? null])).toEqual([["kill:3:root", bad.headline], ["kill:1:root", null]]);
      // Sent again: its old line gives way to the new one.
      calls = begun(calls, "kill:3:root")!;
      expect(calls.filter((c) => c.key === "kill:3:root")).toEqual([{ key: "kill:3:root", label: "kill:3:root", sending: true, outcome: null }]);
    }
    // An answer of another call that is not good is replaced as before: only a kill's is kept.
    expect(begun(endCall(begun([], "other")!, "other", unknown), "kill:1:root")!.map((c) => c.key)).toEqual(["kill:1:root"]);
  });
  it("a kill begun while a clear on its scope, or on every engine, is on its way: both lines are marked, and stay marked", () => {
    const clear = (scope: string) => beginCall([], "other", "Clear kill", { kind: "kill_clear", scope })!;
    const kill = (calls: readonly ControlCall[], scope: string) => beginCall(calls, `kill:3:${scope}`, "Kill 3", { kind: "kill", scope })!;
    for (const [cleared, killed, raced] of [["root", "root", true], ["gap_hunter", "gap_hunter", true], ["root", "gap_hunter", true], ["gap_hunter", "root", false], ["gap_hunter", "options_clone", false]] as const) {
      const both = kill(clear(cleared), killed);
      expect(both.map((c) => c.clearRace === true), `clear ${cleared}, kill ${killed}`).toEqual([raced, raced]);
    }
    // A clear whose answer is already in, and a disarm on its way, mark nothing.
    expect(kill(endCall(clear("root"), "other", done), "root").some((c) => c.clearRace)).toBe(false);
    expect(kill(beginCall([], "other", "Disarm", { kind: "disarm" })!, "root").some((c) => c.clearRace)).toBe(false);
    // A clear given up on with nothing known may still land (a slow api holds it): a kill sent after is marked, and
    // the clear's line stays beside it. A clear that was refused, or done, is over and marks nothing.
    for (const [headline, tone, raced] of [["Outcome unknown", "warn", true], ["Not confirmed", "bad", true], ["Not sent or not confirmed", "bad", true], ["Refused", "bad", false], ["Took effect, not audited", "warn", false]] as const) {
      const after = kill(endCall(clear("root"), "other", { tone, headline, detail: "x" }), "root");
      expect(after.map((c) => [c.key, c.clearRace === true]), headline).toEqual(raced ? [["other", true], ["kill:3:root", true]] : [["kill:3:root", false]]);
    }
    // The marks stay when the answers come, and a marked kill's line is kept through a later call even when it said done.
    let calls = kill(clear("root"), "root");
    calls = endCall(endCall(calls, "kill:3:root", done), "other", done);
    expect(calls.map((c) => c.clearRace)).toEqual([true, true]);
    calls = beginCall(calls, "kill:1:root", "Kill 1", { kind: "kill", scope: "root" })!;
    expect(calls.map((c) => c.key)).toEqual(["kill:3:root", "kill:1:root"]);
    expect(calls[0]!.clearRace).toBe(true);
  });
  it("a clear that ends good takes away the kept lines of the kills it covers that were sent before it, and no others", () => {
    const unknown = { tone: "warn" as const, headline: "Outcome unknown", detail: "x" };
    const kill = (calls: readonly ControlCall[], level: number, scope: string) => beginCall(calls, `kill:${level}:${scope}`, `Kill ${level} ${scope}`, { kind: "kill", scope })!;
    const clear = (calls: readonly ControlCall[], scope: string) => beginCall(calls, "other", "Clear kill", { kind: "kill_clear", scope })!;
    // Two kills whose outcome is not known: on every engine and on one engine.
    let held: readonly ControlCall[] = endCall(kill([], 3, "root"), "kill:3:root", unknown);
    held = endCall(kill(held, 2, "gap_hunter"), "kill:2:gap_hunter", unknown);
    expect(held.map((c) => c.key)).toEqual(["kill:3:root", "kill:2:gap_hunter"]);
    // A clear on the engine, done: that engine's line goes, the root kill's stays.
    expect(endCall(clear(held, "gap_hunter"), "other", done).map((c) => c.key)).toEqual(["kill:3:root", "other"]);
    // A clear on every engine, done: both go.
    expect(endCall(clear(held, "root"), "other", done).map((c) => c.key)).toEqual(["other"]);
    // A clear that was refused, or whose outcome is not known, takes nothing away.
    for (const o of [{ tone: "bad" as const, headline: "Refused", detail: "x" }, unknown]) expect(endCall(clear(held, "root"), "other", o).map((c) => c.key)).toEqual(["kill:3:root", "kill:2:gap_hunter", "other"]);
    // A kill sent while the clear was out is not taken away by it: which came second is not known, and its mark stays.
    const crossed = endCall(endCall(kill(clear(held, "root"), 1, "root"), "kill:1:root", done), "other", done);
    expect(crossed.map((c) => [c.key, c.clearRace === true])).toEqual([["other", true], ["kill:1:root", true]]);
    // A kill still on its way is never taken off the list.
    const out = kill([], 3, "root");
    expect(endCall(clear(out, "root"), "other", done).map((c) => [c.key, c.sending])).toEqual([["kill:3:root", true], ["other", false]]);
    // A clear recorded with no scope is not read as a clear on every engine: it takes nothing away.
    expect(endCall(beginCall(held, "other", "Clear kill", { kind: "kill_clear" })!, "other", done).map((c) => c.key)).toEqual(["kill:3:root", "kill:2:gap_hunter", "other"]);
    // Another call that ends good (a disarm) takes no kill line away.
    expect(endCall(beginCall(held, "other", "Disarm", { kind: "disarm" })!, "other", done).map((c) => c.key)).toEqual(["kill:3:root", "kill:2:gap_hunter", "other"]);
  });
  it("a clear takes away only kill lines that were already answered when it was sent: a kill still out then keeps its line, whatever it ends as", () => {
    const unknown = { tone: "warn" as const, headline: "Outcome unknown", detail: "x" };
    const kill = (calls: readonly ControlCall[], level: number, scope: string) => beginCall(calls, `kill:${level}:${scope}`, `Kill ${level} ${scope}`, { kind: "kill", scope })!;
    const clear = (calls: readonly ControlCall[], scope: string) => beginCall(calls, "other", "Clear kill", { kind: "kill_clear", scope })!;
    // Kill 3 on every engine is out; a clear on every engine is sent meanwhile.
    const both = clear(kill([], 3, "root"), "root");
    // The kill gets no answer in time; then the clear is done. The api may still take the kill after the clear:
    // the line that says its outcome is not known stays.
    const late = endCall(endCall(both, "kill:3:root", unknown), "other", done);
    expect(late.map((c) => [c.key, c.outcome?.headline])).toEqual([["kill:3:root", "Outcome unknown"], ["other", done.headline]]);
    expect(isKept(late[0]!)).toBe(true);
    // The same when the kill was refused, or said done, before the clear's answer came.
    for (const o of [{ tone: "bad" as const, headline: "Refused", detail: "x" }, done]) expect(endCall(endCall(both, "kill:3:root", o), "other", done).map((c) => c.key)).toEqual(["kill:3:root", "other"]);
    // And when the clear's answer comes first.
    expect(endCall(endCall(both, "other", done), "kill:3:root", unknown).map((c) => c.key)).toEqual(["kill:3:root", "other"]);
    // Of two kills, one answered and one still out when the clear was sent, only the answered one's line goes.
    const mixed = clear(kill(endCall(kill([], 2, "root"), "kill:2:root", unknown), 3, "root"), "root");
    expect(endCall(endCall(mixed, "kill:3:root", unknown), "other", done).map((c) => c.key)).toEqual(["kill:3:root", "other"]);
    // An engine's clear settles only that engine's answered kill.
    const scoped = clear(kill(endCall(kill([], 2, "gap_hunter"), "kill:2:gap_hunter", unknown), 3, "gap_hunter"), "gap_hunter");
    expect(endCall(endCall(scoped, "kill:3:gap_hunter", unknown), "other", done).map((c) => c.key)).toEqual(["kill:3:gap_hunter", "other"]);
  });
  it("a kill answered before a clear and sent again while that clear is out keeps its new line when the clear is done", () => {
    const unknown = { tone: "warn" as const, headline: "Outcome unknown", detail: "x" };
    const kill = (calls: readonly ControlCall[]) => beginCall(calls, "kill:3:root", "Kill 3 root", { kind: "kill", scope: "root" })!;
    // Kill 3 on every engine is answered; then a clear on every engine is sent, and notes that kill as answered.
    const cleared = beginCall(endCall(kill([]), "kill:3:root", unknown), "other", "Clear kill", { kind: "kill_clear", scope: "root" })!;
    expect(cleared.find((c) => c.key === "other")?.settles).toEqual(["kill:3:root"]);
    // The same kill is sent again while the clear is out: its new line is below the clear's, with the same key.
    const again = endCall(kill(cleared), "kill:3:root", unknown);
    expect(again.map((c) => c.key)).toEqual(["other", "kill:3:root"]);
    // The clear is done. The line is the later kill's, not the one the clear noted: it stays, with its mark.
    const after = endCall(again, "other", done);
    expect(after.map((c) => [c.key, c.outcome?.headline, c.clearRace === true])).toEqual([["other", done.headline, true], ["kill:3:root", "Outcome unknown", true]]);
  });
  it("a kept line can be dismissed by the owner; a call still on its way cannot", () => {
    const unknown = { tone: "warn" as const, headline: "Outcome unknown", detail: "x" };
    const held = endCall(begun(begun([], "other")!, "kill:3:root")!, "kill:3:root", unknown);
    expect(isKept(held[1]!)).toBe(true);
    expect(isKept(held[0]!)).toBe(false); // on its way
    expect(isKept({ key: "kill:1:root", label: "k", sending: false, outcome: done })).toBe(false); // said done
    expect(isKept({ key: "kill:1:root", label: "k", sending: false, outcome: done, clearRace: true })).toBe(true);
    expect(isKept({ key: "other", label: "Disarm", sending: false, outcome: unknown })).toBe(false); // not a kill: replaced by the next call
    expect(dismissCall(held, "kill:3:root").map((c) => c.key)).toEqual(["other"]);
    expect(dismissCall(held, "other")).toEqual(held);
  });
  it("each call is named in the owner's words", () => {
    expect(controlLabel("kill", 3, "root")).toBe("Kill 3, every engine");
    expect(controlLabel("kill", 1, "options_clone")).toBe("Kill 1, options clone only");
    expect(controlLabel("disarm")).toBe("Disarm");
    expect(controlLabel("kill_clear")).toBe("Clear kill");
  });
});

describe("sending a control call from the browser", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("says the api's answer in the shared words, and posts to the console's own route", async () => {
    const fetched = vi.fn(async () => answer(200, { record: { type: "kill" }, audit: { seq: 9 } }));
    vi.stubGlobal("fetch", fetched);
    expect(await postControl("kill", { ...CONTROL_CALL_HEADERS }, killBody("root", 3, "OWNER"))).toMatchObject({ tone: "good", headline: "Done and audited" });
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/control/kill");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ scope: "root", state: 3, reason_code: "OWNER" });
    // A redirect is never followed to some other page's answer, and a kill is not cancelled by the page going away.
    expect(init.redirect).toBe("error");
    expect(init.keepalive).toBe(true);
  });
  it("only a kill outlives its page: an arm, a disarm, a clear or a close does not", async () => {
    const fetched = vi.fn(async () => answer(200, { record: {}, audit: { seq: 9 } }));
    vi.stubGlobal("fetch", fetched);
    for (const action of ["arm", "disarm", "kill_clear", "close_delivery"]) {
      await postControl(action, {}, {});
      expect((fetched.mock.calls.at(-1) as unknown as [string, RequestInit])[1].keepalive, action).toBe(false);
    }
  });
  it("headers in time and a body that comes after the wait is over: outcome unknown at the end of the wait, not later and not as done", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        status: 200,
        // The body arrives well after the wait, and does not stop when the call is given up.
        json: () => new Promise((resolve) => setTimeout(() => resolve({ record: { type: "kill" }, audit: { seq: 9 } }), CONTROL_CALL_TIMEOUT_MS + 5_000)),
      })),
    );
    let said: unknown = null;
    void postControl("kill", {}, {}).then((o) => (said = o));
    await vi.advanceTimersByTimeAsync(CONTROL_CALL_TIMEOUT_MS - 1);
    expect(said).toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    expect(said).toMatchObject({ tone: "warn", headline: "Outcome unknown" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(said).toMatchObject({ headline: "Outcome unknown" });
    expect((said as { detail: string }).detail).toMatch(/No answer came within 20 s/);
  });
  it("a route that gives no answer of any kind is not sent or not confirmed: which of the two is not known", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("failed to fetch"))));
    const said = await postControl("kill", {}, {});
    expect(said).toEqual(unreachedOutcome());
    expect(said).toMatchObject({ tone: "bad", headline: "Not sent or not confirmed" });
    expect(said.detail).toMatch(/^The console could not be reached: no answer came back/);
    expect(said.detail).toMatch(/may not have been sent, or it may have reached the api and taken effect/);
    // Never worded as a refusal or as done.
    expect(said.detail).not.toMatch(/Nothing changed|audited/);
  });
  it("an answer that came back keeps its own words: a 502 from the console's route is the api not reached, not this", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(502, { error: "API_UNREACHABLE" })));
    expect(await postControl("kill", {}, {})).toMatchObject({ headline: "Not confirmed" });
  });
  it("no answer in time ends as outcome unknown, in words that point at the audit log, and never as a refusal", async () => {
    vi.useFakeTimers();
    let aborted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new DOMException("aborted", "AbortError"));
            });
          }),
      ),
    );
    let said: unknown = null;
    void postControl("kill", {}, {}).then((o) => (said = o));
    await vi.advanceTimersByTimeAsync(CONTROL_CALL_TIMEOUT_MS - 1);
    expect(said).toBeNull();
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(aborted).toBe(true);
    expect(said).toMatchObject({ tone: "warn", headline: "Outcome unknown" });
    expect((said as { detail: string }).detail).toMatch(/may have taken effect: check the audit log/);
    expect((said as { detail: string }).detail).not.toMatch(/Nothing changed/);
  });
  it("offline, nothing is sent: the call is refused in words that say so, and is not kept to be sent later", async () => {
    const fetched = vi.fn(async () => answer(200, { record: { type: "kill" }, audit: { seq: 9 } }));
    vi.stubGlobal("fetch", fetched);
    vi.stubGlobal("navigator", { onLine: false });
    for (const action of ["kill", "kill_clear", "arm", "disarm", "close_delivery"]) {
      const said = await postControl(action, { ...CONTROL_CALL_HEADERS }, killBody("root", 1, "OWNER"));
      expect(said, action).toEqual(notSentOffline());
      expect(said.tone).toBe("bad");
      expect(said.headline).toBe("Not sent");
      expect(said.detail).toMatch(/offline, so the call was not sent and nothing changed/);
      expect(said.detail).toMatch(/not kept to be sent later/);
    }
    expect(fetched).not.toHaveBeenCalled();
    // The network is back: the next call goes out as any other. Nothing was held over from the refused ones.
    vi.stubGlobal("navigator", { onLine: true });
    expect(await postControl("kill", {}, {})).toMatchObject({ headline: "Done and audited" });
    expect(fetched).toHaveBeenCalledTimes(1);
  });
  it("online by the browser's word is no promise: a call that breaks on the way may have been sent, so it is never just 'not sent'", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("failed to fetch"))));
    const said = await postControl("kill", {}, {});
    expect(said.headline).toBe("Not sent or not confirmed");
    expect(said.headline).not.toBe(notSentOffline().headline);
    expect(said.detail).toMatch(/may have reached the api and taken effect/);
  });
  it("a browser that does not say whether it is online is not taken as offline", async () => {
    const fetched = vi.fn(async () => answer(200, { record: { type: "kill" }, audit: { seq: 9 } }));
    vi.stubGlobal("fetch", fetched);
    vi.stubGlobal("navigator", {});
    expect(await postControl("kill", {}, {})).toMatchObject({ headline: "Done and audited" });
    expect(fetched).toHaveBeenCalledTimes(1);
  });
  it("a kill refused offline can be sent again at once, stays on screen until then, and a clear refused offline crosses no kill", () => {
    const k = controlKey("kill", 1, "root");
    const refused = endCall(beginCall([], k, "Kill 1, every engine", { kind: "kill", scope: "root" })!, k, notSentOffline());
    expect(isSending(refused, k)).toBe(false);
    // Not "done": the line is kept, with a dismiss, until that kill is sent again.
    expect(isKept(refused[0]!)).toBe(true);
    expect(beginCall(refused, k, "Kill 1, every engine", { kind: "kill", scope: "root" })).not.toBeNull();
    // A clear that was never sent cannot take a kill off later: a kill sent after it is not marked as crossed.
    const c = controlKey("kill_clear");
    const clearRefused = endCall(beginCall([], c, "Clear kill", { kind: "kill_clear", scope: "root" })!, c, notSentOffline());
    const next = beginCall(clearRefused, k, "Kill 1, every engine", { kind: "kill", scope: "root" })!;
    expect(next.some((x) => x.clearRace === true)).toBe(false);
  });
  it("waits longer than the console's own route waits for the api", () => {
    expect(CONTROL_CALL_TIMEOUT_MS).toBeGreaterThan(15_000);
  });
});

describe("leaving the page while a call is out", () => {
  const out: ControlCall[] = [{ key: "kill:3:root", label: "Kill 3", sending: true, outcome: null }];
  const answered: ControlCall[] = [{ key: "kill:3:root", label: "Kill 3", sending: false, outcome: { tone: "good", headline: "Done and audited", detail: "x" } }];
  const event = () => ({ preventDefault: vi.fn(), returnValue: undefined as string | undefined });

  it("is asked about, in the way every browser understands: the default is prevented and the return value is set", () => {
    const e = event();
    askBeforeLeaving(e, out);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(e.returnValue).toBe("");
  });
  it("is not asked about once every answer is in, or when nothing was sent", () => {
    for (const calls of [answered, []]) {
      const e = event();
      askBeforeLeaving(e, calls);
      expect(e.preventDefault).not.toHaveBeenCalled();
      expect(e.returnValue).toBeUndefined();
    }
  });
});
