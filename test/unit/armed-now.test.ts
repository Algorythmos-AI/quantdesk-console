import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArmedNowLine } from "@/components/client/armed-now";
import { armedNowOf, armedNowWords } from "@/lib/armed-now";
import type { ControlState } from "@/lib/types";

// Whether the desk is armed now is the account's own arm in the control state: not what automatic arming says. A yes
// that is withdrawn after tonight's arming was taken ends later nights only, so the two are said side by side.

const NOW = Date.parse("2027-02-10T16:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const END = "2027-02-10T21:00:00Z";
const UNTIL = "Thu, Feb 11, 08:00 Sydney (Wed, Feb 10, 16:00 New York)";
const rec = { account_ref: "paper-main", issued_at: iso(NOW - 3_600_000), expires_at: END, budgets: [], per_trade_max_loss_usd: 5, per_day_max_loss_usd: 15, per_week_max_loss_usd: 30, max_positions: 2, max_gross_usd: 90 };
type Arm = ControlState["arms"][number];
const arm = (over: Partial<Arm> = {}): Arm => ({ account_ref: "paper-main", armed: true, record: rec, seq: 5, disarm: null, ...over });
const control = (arms: Arm[], over: Partial<ControlState> = {}): { ok: true; data: ControlState } => ({ ok: true, data: { as_of: iso(NOW - 2_000), arms, kill: { root: { state: null, unreadable: false }, engines: {} }, audit_head: { seq: 5, hash: "a" }, ...over } });
const words = (c: Parameters<typeof armedNowOf>[0], since = 0) => armedNowWords(armedNowOf(c, new Date(NOW)), since);

describe("whether the desk is armed now, from the control state", () => {
  it("armed: says so, until when in both cities, and what ends it", () => {
    const w = words(control([arm()]));
    expect(w.state).toBe("armed");
    expect(w.words).toContain(`The desk is armed now, until ${UNTIL}.`);
    expect(w.words).toMatch(/Stop, or Disarm on the Live page, ends it\./);
  });
  it("a kill in force does not hide it, and it is then not said that the desk can still trade", () => {
    expect(words(control([arm()])).words).toContain("It can still trade until then, whatever automatic arming says.");
    const killed = words(control([arm()], { kill: { root: { state: 1, unreadable: false }, engines: {} } }));
    expect(killed.state).toBe("armed");
    expect(killed.words).toContain(`The desk is armed now, until ${UNTIL}.`);
    expect(killed.words).not.toMatch(/trades?\b/);
  });
  it("a kill of one engine names it and says that the others can still trade; when every engine is stopped, none can", () => {
    const off = { state: null, unreadable: false, source: null };
    const on = { state: 1, unreadable: false, source: "engine" };
    const engines = (gap_hunter: object, options_clone: object) => words(control([arm()], { kill: { root: { state: null, unreadable: false }, engines: { gap_hunter, options_clone } } } as Partial<ControlState>)).words;
    expect(engines(on, off)).toContain("The kill switch of Gap Hunter is on: the others can still trade until then, whatever automatic arming says.");
    expect(engines({ ...off, unreadable: true }, off)).toContain("The kill switch of Gap Hunter could not be read, which counts as on: the others can still trade until then");
    expect(engines(on, on)).toContain("That arming stands until then");
    expect(engines(on, on)).not.toMatch(/trades?\b/);
    expect(engines(off, off)).toContain("It can still trade until then");
  });
  it("several accounts are each named with their own end", () => {
    const two = words(control([arm(), arm({ account_ref: "paper-two", record: { ...rec, account_ref: "paper-two", expires_at: "2027-02-10T20:00:00Z" } }), arm({ account_ref: "paper-three", armed: false, record: null })]));
    expect(two.words).toContain(`paper-main until ${UNTIL}`);
    expect(two.words).toContain("paper-two until Thu, Feb 11, 07:00 Sydney (Wed, Feb 10, 15:00 New York)");
    expect(two.words).not.toContain("paper-three");
  });
  it("not armed, or an arming whose window has ended, at the draw or since: nothing is claimed", () => {
    for (const c of [control([arm({ armed: false, record: null })]), control([arm({ record: { ...rec, expires_at: iso(NOW - 1) } })])]) expect(words(c)).toEqual({ state: "not_armed", words: null });
    const soon = control([arm({ record: { ...rec, expires_at: iso(NOW + 10_000) } })]);
    expect(words(soon, 5).state).toBe("armed");
    expect(words(soon, 11).state).toBe("not_armed");
  });
  it("a read that failed, is late, has no time of its own, lists no account or has an end that cannot be read: not known whether tonight trades", () => {
    const cases: [Parameters<typeof armedNowOf>[0], number][] = [
      [{ ok: false }, 0],
      [control([arm()]), 31],
      [control([arm({ armed: false, record: null })]), 31],
      [control([arm()], { as_of: iso(NOW - 3_600_000) }), 0],
      [control([arm()], { as_of: "soon" }), 0],
      [control([]), 0],
      [control([arm({ record: { ...rec, expires_at: "tonight" } })]), 0],
    ];
    for (const [c, since] of cases) {
      const w = words(c, since);
      expect(w.state, JSON.stringify([c, since])).toBe("not_known");
      expect(w.words).toMatch(/not known whether the desk is armed now, and so whether it can still trade tonight/);
      expect(w.words).toMatch(/Stop, or Disarm on the Live page, ends it if it is\./);
    }
  });
  it("one account armed and another that cannot be read: both are said", () => {
    const w = words(control([arm(), arm({ account_ref: "paper-two", record: { ...rec, expires_at: "tonight" } })]));
    expect(w.state).toBe("armed");
    expect(w.words).toMatch(/not known.*paper-two/);
  });
  it("the line draws the words, and nothing when the desk is not armed", () => {
    const draw = (c: Parameters<typeof armedNowOf>[0]) => renderToStaticMarkup(h(ArmedNowLine, { read: armedNowOf(c, new Date(NOW)), stamp: 1 }));
    expect(draw(control([arm()]))).toMatch(/data-armed="armed".*The desk is armed now, until/s);
    expect(draw({ ok: false })).toMatch(/data-armed="not_known"/);
    expect(draw(control([arm({ armed: false, record: null })]))).toBe("");
  });
});
