import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { GiveForm, Results, StandingSwitch, WithdrawConfirm } from "@/components/client/standing-switch";
import { SwitchLimitsCard, SwitchStateCard } from "@/components/standing-parts";
import { EMPTY_GRANT, grantBody, grantFigures, grantProblems, LIMITS_DIFFER_WORDS, NO_CALLS, NOT_ON_YET_WORDS, READ_FAILED, standingOutcome, standingView, type StandingRead } from "@/lib/standing-switch";
import { autoAnswer, KILLS_READ } from "../mock-api/auto";

// Everything here is invented: the figures, the times, the account label and the one-time code.
const CODE = "913527";
const NOW = new Date("2026-12-01T15:00:00Z");
const FIGURES = { budgets: [{ engine: "options_clone", usd: 70 }], per_trade_max_loss_usd: 5, per_day_max_loss_usd: 15, per_week_max_loss_usd: 40, max_positions: 2, max_gross_usd: 90 };
const read = (state: unknown, autoOver: Record<string, unknown> = {}, swOver: Record<string, unknown> = {}, asOf = "2026-12-01T14:59:58Z"): StandingRead => ({
  ok: true,
  asOf,
  view: standingView({ as_of: asOf, kill: KILLS_READ, auto: autoAnswer({ granted: true, granted_at: "2026-11-30T03:00:00Z", grant_figures: FIGURES, grant_figures_sha256: "ab".repeat(32), figures_match: true, figures_checked_at: "2026-12-01T14:48:00Z", ...autoOver }, { state, reported_at: "2026-12-01T14:59:30Z", ...swOver }) }),
});
const FAILED: StandingRead = { ok: false, reason: "unavailable", view: READ_FAILED };
const NO_AUTO: StandingRead = { ok: true, asOf: "2026-12-01T14:59:58Z", view: standingView({ as_of: "2026-12-01T14:59:58Z" }) };
const EVERY: [string, StandingRead][] = [
  ["on", read("on")],
  ["off", read("off", { granted: false, grant_figures: null, figures_match: null })],
  ["suspended", read("suspended", {}, { reason_code: "LATCH_SELL_REFUSED", since: "2026-12-01T14:49:00Z" })],
  ["not_known", read("not_known")],
  ["an unknown state word", read("armed")],
  ["no auto in the answer", NO_AUTO],
  ["a failed read", FAILED],
];
const state = (r: StandingRead) => renderToStaticMarkup(h(SwitchStateCard, { read: r, now: NOW }));
const limits = (r: StandingRead) => renderToStaticMarkup(h(SwitchLimitsCard, { read: r }));
const controls = (over: Partial<Parameters<typeof StandingSwitch>[0]> = {}) => renderToStaticMarkup(h(StandingSwitch, { accounts: [], engines: ["gap_hunter", "options_clone"], envs: {}, listsLate: false, ...over }));
const badge = (html: string) => /<span data-slot="badge" data-tone="([a-z]+)"[^>]*>(<svg[^>]*>.*?<\/svg>)([^<]*)<\/span>/.exec(html);

describe("the state card", () => {
  it("a yes for other limits: the words once, and no word on the card that it is on", () => {
    const html = state(read("on", { figures_match: false }));
    expect(html).toContain(LIMITS_DIFFER_WORDS);
    expect(html).toContain("Limits differ");
    expect(html).not.toMatch(/arming is on|>On[,<]|see below/);
  });
  it("an old answer: what it said, and that it is not to be counted on being off", () => {
    for (const asOf of ["2026-12-01T14:58:00Z", "not a time"]) for (const r of [read("on", {}, {}, asOf), read("off", { granted: false }, {}, asOf)]) expect(state(r)).toContain("Do not count on it being off.");
  });

  it("says each state in words, with an icon and a word beside any colour", () => {
    expect(state(read("on"))).toContain("Automatic arming is on.");
    expect(state(EVERY[1]![1])).toContain("Automatic arming is off.");
    expect(state(EVERY[2]![1])).toContain("Suspended since Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York) because the broker refused a sell three times. It stays suspended until the cause is fixed and you switch it on again.");
    expect(state(read("not_known"))).toContain("Not known: your yes stands, but the order service has not reported. The desk may still arm itself. To be sure it does not, switch it off here.");
    expect(state(NO_AUTO)).toContain("Not known: the api&#x27;s answer does not say. Do not count on it being off.");
    expect(state(FAILED)).toContain("Not known: the state could not be read. Do not count on it being off.");
    expect(state(FAILED)).toContain("The api could not be reached.");
    for (const [name, r] of EVERY) {
      const b = badge(state(r));
      expect(b, name).not.toBeNull();
      expect(b![3]!.trim().length, name).toBeGreaterThan(1);
    }
  });

  it("is green only for on with figures that match", () => {
    expect(badge(state(read("on")))![1]).toBe("good");
    for (const [name, r] of EVERY.slice(1)) expect(state(r), name).not.toContain('data-tone="good"');
    for (const match of [false, null]) expect(state(read("on", { figures_match: match }))).not.toContain('data-tone="good"');
    // An answer whose own time is old, or cannot be read, is not a current "on".
    expect(state(read("on", {}, {}, "2026-12-01T14:58:00Z"))).not.toContain('data-tone="good"');
    expect(state(read("on", {}, {}, "2026-12-01T14:58:00Z"))).toContain("On, but late");
    expect(state(read("on", {}, {}, "not a time"))).toContain("On, age unknown");
  });

  it("draws nothing but an explicit on as on", () => {
    for (const [name, r] of EVERY.slice(1)) {
      expect(state(r), name).not.toContain("Automatic arming is on.");
      expect(state(r), name).not.toMatch(/>On[,<]/);
    }
  });

  it("never says the desk is armed now, whatever the api says of tonight: also when an arming was taken and let go since", () => {
    const night = { ny_date: "2026-12-01", attempted: true, refused: false, armed: false, taken: true, judged: true };
    const plain = state(read("on")) + limits(read("on"));
    for (const [n, outcome] of [[night, "taken"], [{ ...night, armed: true }, "taken"], [{ ...night, taken: false }, "did_not_arm"]] as const) {
      const r = read("on", { night: n, outcome });
      expect(state(r) + limits(r)).toBe(plain);
    }
    // "On" is said of the switch: that it is armed is said in the strip at the top, from the arming record.
    expect(plain).not.toMatch(/\barmed\b/i);
  });

  it("has one heading, and prints no code and no hash of the answer as they came", () => {
    const html = state(read("suspended", {}, { reason_code: "SOMETHING_NEW", since: "2026-12-01T14:49:00Z" }));
    expect(html.match(/<h2/g)).toHaveLength(1);
    expect(html).toContain("because code SOMETHING_NEW: not in the list yet.");
    expect(state(read("on"))).not.toContain("ab".repeat(32));
  });
});

describe("the limits it covers", () => {
  it("never says that no yes is in force while the kill files cannot be read", () => {
    const unread: StandingRead = { ok: true, asOf: "2026-12-01T14:59:58Z", view: standingView({ as_of: "2026-12-01T14:59:58Z", kill: { ...KILLS_READ, root: { state: 1, unreadable: true } }, auto: autoAnswer() }) };
    expect(limits(unread)).not.toContain("No standing yes is in force");
    expect(limits(unread)).toContain("The api&#x27;s answer carries no limits this page can read");
    expect(state(unread)).toContain("Not known: the kill files could not be read");
  });

  it("lists the figures as the Live page lists an arming's", () => {
    const html = limits(read("on"));
    expect(html).toContain('data-testid="dollar-limits"');
    for (const s of ["Most lost on one trade", "US$5.00", "Most lost in a day", "US$15.00", "Most lost in a week", "US$40.00", "Most gross exposure", "US$90.00", "Options Clone US$70.00", "most positions at once 2"]) expect(html).toContain(s);
    expect(html).toContain("Matches the server: yes");
    expect(html).toContain('data-match="yes"');
  });

  it("says in words that a yes given for other limits must be given again", () => {
    const html = limits(read("on", { figures_match: false }));
    expect(html).toContain("Matches the server: no");
    expect(html).toContain("Your yes was given for other limits than the server holds now. If a fault stopped the desk, its cause must be fixed first. Then it must be given again.");
    expect(html).not.toContain('data-tone="good"');
  });

  it("says not checked yet when the server has not checked, neither green nor red", () => {
    const html = limits(read("on", { figures_match: null, figures_checked_at: null }));
    expect(html).toContain("Matches the server: not checked yet");
    expect(html).toContain('data-match="not-checked-yet"');
    expect(html).not.toMatch(/data-tone="(good|bad)"/);
    expect(html).not.toContain("Last checked");
    expect(state(read("on", { figures_match: null }))).toContain("The server has not checked its limits yet: see below.");
  });

  it("says when they were last checked, in both times, when the api says it", () => {
    for (const figures_match of [true, false, null]) {
      expect(limits(read("on", { figures_match, figures_checked_at: "2026-12-01T14:49:00Z" })), String(figures_match)).toContain("Last checked Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York).");
      expect(limits(read("on", { figures_match, figures_checked_at: "soon" }))).not.toContain("Last checked");
    }
  });

  it("says limits checked before this yes was given as not checked yet, in amber, never as a match or a difference", () => {
    for (const figures_match of [true, false]) {
      const r = read("on", { figures_match, figures_checked_at: "2026-11-27T14:48:00Z" });
      const html = limits(r);
      expect(html).toContain("Matches the server: not checked yet");
      expect(html).toContain("The server&#x27;s last check was before you gave this yes.");
      expect(html).toContain("Last checked Sat, Nov 28, 01:48 Sydney (Fri, Nov 27, 09:48 New York).");
      expect(html).toContain('data-tone="warn"');
      expect(html + state(r)).not.toMatch(/data-tone="(good|bad)"|must be given again|are not the ones/);
      expect(state(r)).toContain("The server has not checked its limits yet: see below.");
    }
  });

  it("leaves the match out when it is off: there is nothing to match", () => {
    for (const over of [{ grant_figures: null, figures_match: null }, { figures_match: true }, { figures_match: false, figures_checked_at: "2026-12-01T14:49:00Z" }]) {
      const html = limits(read("off", { granted: false, ...over }));
      expect(html).not.toContain("Matches the server");
      expect(html).not.toContain("Last checked");
    }
    // Any other state still says it, also one that is not known.
    for (const r of [read("on"), read("suspended"), read("not_known"), NO_AUTO, FAILED]) expect(limits(r)).toContain("Matches the server");
  });

  it("says not known when the api does not say, and never yes", () => {
    for (const r of [read("on", { figures_match: undefined }), read("on", { figures_match: "true" }), NO_AUTO, FAILED]) {
      const html = limits(r);
      expect(html).toContain("Matches the server: not known");
      expect(html).not.toContain("Matches the server: yes");
      expect(html).not.toContain('data-tone="good"');
    }
  });

  it("draws no figure it could not read, and says so", () => {
    for (const r of [read("on", { grant_figures: { ...FIGURES, max_gross_usd: "90" } }), NO_AUTO, FAILED]) {
      const html = limits(r);
      expect(html).not.toContain('data-testid="dollar-limits"');
      expect(html).not.toContain("US$");
    }
    expect(limits(read("off", { granted: false, grant_figures: null, figures_match: null }))).toContain("No standing yes is in force, so it covers no limits.");
    expect(limits(FAILED)).toContain("could not be read");
  });
});

describe("the two controls", () => {
  it("offers the withdrawal whatever was read, with nothing read at all, and with lists that are late", () => {
    for (const over of [{}, { accounts: ["paper-main"] }, { listsLate: true }, { accounts: ["paper-main", "paper-second"], listsLate: true }]) {
      const html = controls(over);
      const withdraw = /<button[^>]*data-testid="withdraw-open"[^>]*>/.exec(html);
      expect(withdraw, JSON.stringify(over)).not.toBeNull();
      expect(withdraw![0]).not.toMatch(/\sdisabled(=|\s|>)/);
      expect(withdraw![0]).toContain("min-h-11");
    }
    // The controls take nothing of the state: no state, and no failed read, can take the withdrawal away.
    const src = readFileSync(new URL("../../src/app/switch/page.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/<StandingSwitchHost\b/);
    expect(/<Pane[^>]*>(?:(?!<\/Pane>)[\s\S])*<StandingSwitchHost/.test(src)).toBe(false);
  });

  it("puts the withdrawal first, and the grant is not the button the eye lands on", () => {
    const html = controls();
    expect(html.indexOf('data-testid="withdraw-open"')).toBeLessThan(html.indexOf('data-testid="give-open"'));
    expect(html.indexOf('data-testid="withdraw-open"')).toBeGreaterThan(-1);
    const give = /<button[^>]*data-testid="give-open"[^>]*>/.exec(html)![0];
    expect(give).toContain("bg-card"); // the outline button
    expect(give).toContain("min-h-11");
    for (const b of html.match(/<button[^>]*aria-haspopup="dialog"[^>]*>/g) ?? []) expect(b).toContain("min-h-11");
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(2);
  });

  it("asks for no code to withdraw, and says what it names", () => {
    const confirm = (accounts: string[]) => renderToStaticMarkup(h(WithdrawConfirm, { accounts, named: "", onName: () => undefined }));
    const none = confirm([]);
    const one = confirm(["paper-main"]);
    const two = confirm(["paper-main", "paper-second"]);
    for (const html of [none, one, two]) {
      expect(html).not.toMatch(/step-up|one-time|inputMode="numeric"/i);
      expect(html).toContain("It needs no code.");
    }
    // One account known: it is named, and there is nothing to fill in.
    expect(one).toContain("on paper-main");
    expect(one).not.toMatch(/<input|<select/);
    // None known: nothing is asked for, and what it then does is said.
    expect(none).toContain("No account is known here, so this names none: it ends every standing yes.");
    expect(none).not.toMatch(/<input|<select|required/);
    for (const html of [one, two]) expect(html).not.toContain("every standing yes");
    // Several: none is picked for the owner.
    expect(two).toMatch(/<option value=""[^>]*>Pick the account<\/option>/);
    expect(two).not.toMatch(/<input/);
  });

  it("says that a desk already armed stays armed after a withdrawal, and where to stop it", () => {
    const html = renderToStaticMarkup(h(WithdrawConfirm, { accounts: ["paper-main"], named: "", onName: () => undefined }));
    expect(html).toContain("A desk that is armed now stays armed");
    expect(html).toContain("use Stop at the top of this page, or Disarm on the Live page");
  });
});

describe("the form to give it", () => {
  const filled = { ...EMPTY_GRANT, account: "paper-main", budgets: { options_clone: "70" }, trade: "5", day: "15", week: "40", positions: "2", gross: "90", code: CODE };
  const form = (over: Partial<Parameters<typeof GiveForm>[0]> = {}) =>
    renderToStaticMarkup(h(GiveForm, { form: filled, review: true, accounts: ["paper-main"], engines: ["gap_hunter", "options_clone"], env: { env: "paper", late: false, armable: true }, refusal: null, onChange: () => undefined, onBudget: () => undefined, ...over }));

  it("says what he is agreeing to before it asks for the code", () => {
    const html = form();
    for (const s of ["PAPER", "account only", "arms itself each trading day", "every check is green", "one contract and one trade"]) expect(html).toContain(s);
    expect(html.indexOf("one contract and one trade")).toBeLessThan(html.indexOf("one-time-code"));
    for (const s of ["US$5.00", "US$15.00", "US$40.00", "US$90.00", "US$70.00", "paper-main"]) expect(html).toContain(s);
  });

  it("holds the code in its own field only: no name, no address, no other text of the page", () => {
    const html = form();
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    const code = inputs.filter((i) => i.includes(CODE));
    expect(code).toHaveLength(1);
    expect(code[0]).toMatch(/autocomplete="one-time-code"/i);
    expect(code[0]).toMatch(/inputmode="numeric"/i);
    expect(code[0]).not.toMatch(/\sname=/);
    expect(html.replace(/<input[^>]*>/g, "")).not.toContain(CODE);
    expect(html).not.toMatch(/<a\b|href=|action=/);
  });

  it("asks for no code until the limits are reviewed, and has no default figure", () => {
    const first = form({ review: false, form: EMPTY_GRANT });
    expect(first).not.toContain("one-time-code");
    for (const i of first.match(/<input[^>]*>/g) ?? []) expect(i).toContain('value=""');
    expect(first).toContain("no defaults");
  });

  it("is not offered on an environment that is not a current PAPER", () => {
    for (const env of [{ env: "live", late: false, armable: true }, { env: "unknown", late: false, armable: false }, { env: "paper", late: true, armable: false }] as const) {
      const html = form({ env, review: false });
      expect(html, env.env).toContain('data-testid="give-env-blocked"');
      expect(html).toContain("is not offered");
    }
    expect(form({ review: false })).not.toContain('data-testid="give-env-blocked"');
    expect(form({ review: false })).toContain("Environment of paper-main");
  });
});

describe("what the review shows and what is sent", () => {
  const engines = ["gap_hunter", "options_clone"];
  const env = { env: "paper", late: false, armable: true } as unknown as Parameters<typeof GiveForm>[0]["env"];
  const form = (over: Partial<typeof EMPTY_GRANT> = {}) => ({ ...EMPTY_GRANT, account: "paper-main", budgets: { gap_hunter: "30", options_clone: "70" }, trade: "5", day: "15", week: "40", positions: "2", gross: "90", ...over });
  const shown = (f: typeof EMPTY_GRANT) => {
    const html = renderToStaticMarkup(h(GiveForm, { form: f, review: true, accounts: ["paper-main"], engines, env, refusal: null, onChange: () => undefined, onBudget: () => undefined })).replace(/<!-- -->/g, "");
    const of = (name: string) => new RegExp(`<li>${name}: (?:US\\$)?([^<]*)</li>`).exec(html)?.[1];
    return { budgets: [{ engine: "gap_hunter", usd: of("Budget, gap hunter") }, { engine: "options_clone", usd: of("Budget, options clone") }], per_trade_max_loss_usd: of("Most lost on one trade"), per_day_max_loss_usd: of("Most lost in a day"), per_week_max_loss_usd: of("Most lost in a week"), max_gross_usd: of("Most gross exposure"), max_positions: of("Most positions") };
  };
  const TYPED = ["1", "5", "4.99", "4.9", "70.01", "1234.56", "100000", " 8 ", "4.999", "70.005", "1.004", "0.999", "1e3", "0x10", "1,000", "2.5"];
  it("are the same figure, field by field, for everything the form lets through", () => {
    let through = 0;
    const fields: [string, (t: string) => typeof EMPTY_GRANT][] = [["trade", (t) => form({ trade: t })], ["day", (t) => form({ day: t })], ["week", (t) => form({ week: t })], ["gross", (t) => form({ gross: t })], ["positions", (t) => form({ positions: t })], ...engines.map((e): [string, (t: string) => typeof EMPTY_GRANT] => [e, (t) => form({ budgets: { ...form().budgets, [e]: t } })])];
    for (const [name, make] of fields)
      for (const t of TYPED) {
        const f = make(t);
        const figures = grantFigures(f, engines);
        if (grantProblems(figures, "paper-main").length > 0) continue;
        through += 1;
        const sent = grantBody("paper-main", "paper", figures) as Record<string, unknown> & { budgets: { engine: string; usd: number }[] };
        const words = shown(f);
        const plain = (v: string | undefined) => (v ?? "nothing shown").replaceAll(",", "");
        for (const k of ["per_trade_max_loss_usd", "per_day_max_loss_usd", "per_week_max_loss_usd", "max_gross_usd"] as const) expect(plain(words[k]), `${name} ${t} ${k}`).toBe((sent as unknown as Record<string, number>)[k]!.toFixed(2));
        for (const k of ["per_trade_max_loss_usd", "per_day_max_loss_usd", "per_week_max_loss_usd", "max_gross_usd"] as const) expect(Number(plain(words[k])), `${name} ${t} ${k}`).toBe((sent as unknown as Record<string, number>)[k]);
        expect(Number(words.max_positions), `${name} ${t}`).toBe(sent.max_positions);
        expect(words.budgets.map((b) => ({ engine: b.engine, usd: Number(plain(b.usd)) })), `${name} ${t}`).toEqual(sent.budgets);
      }
    expect(through).toBeGreaterThan(30);
  });
});

// The yes is the api's word and whether it counts the order service's: the card never says more than the two times show.
describe("a yes the order service has not answered, on the card", () => {
  const YES = "2026-12-01T14:57:00Z";
  /** A yes given three minutes before the draw, its limits checked since, and the order service's last report at `reported_at`. */
  const yes = (state: string, reported_at: string | null, sw: Record<string, unknown> = {}) => read(state, { granted_at: YES, figures_checked_at: "2026-12-01T14:58:00Z" }, { reported_at, ...sw });
  const KILL = { reason_code: "KILL", since: "2026-12-01T14:49:00Z" };
  const BEFORE = "2026-12-01T14:56:40Z";
  const AFTER = "2026-12-01T14:57:40Z";

  it("on from a report older than the yes is not drawn as on, nor as off, and not in green", () => {
    for (const reported_at of [BEFORE, YES, null]) {
      const html = state(yes("on", reported_at));
      const b = badge(html);
      expect([b![1], b![3]!.trim()], String(reported_at)).toEqual(["warn", "Yes in, not answered yet"]);
      expect(html).toContain("Your yes is in, but the order service has not answered it yet: it has sent no report since. Whether automatic arming is on is not known. Look again in a few minutes. Do not count on it being off.");
      expect(html).not.toContain('data-tone="good"');
      expect(html).not.toMatch(/arming is on\.|arming is off|>On[,<]|>Off[,<]/);
    }
    // Both times are on the card, so the owner sees which came first.
    const html = state(yes("on", BEFORE));
    expect(html).toContain("Your yes was given Wed, Dec 2, 01:57 Sydney (Tue, Dec 1, 09:57 New York).");
    expect(html).toContain("The order service last reported Wed, Dec 2, 01:56 Sydney (Tue, Dec 1, 09:56 New York).");
  });

  it("suspended from a report older than the yes says what that report said, and asks for no new yes", () => {
    const html = state(yes("suspended", BEFORE, KILL));
    expect(badge(html)![3]!.trim()).toBe("Yes in, not answered yet");
    expect(html).toContain("Its last one said suspended since Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York) because a kill was set. Look again in a few minutes. Do not count on it being off.");
    expect(html).not.toMatch(/switch it on again|give the yes again|stays suspended|arming is off/);
  });

  it("suspended from a report within four minutes after the yes: still suspended, with when to look again and what to do then", () => {
    const html = state(yes("suspended", AFTER, KILL));
    const b = badge(html);
    expect([b![1], b![3]!.trim()]).toEqual(["warn", "Still suspended"]);
    expect(html).toContain("The order service has reported since your yes and still says so: it may not have counted the yes yet, the yes may have come too soon after the stop, or something new has suspended it since.");
    expect(html).toContain("If it still says suspended 4 minutes after your yes, look at the cause: once it is fixed, give the yes again. Meanwhile do not count on it being off.");
    expect(html).not.toMatch(/stays suspended|arming is off|dropped/);
  });

  it("a new fault in the first minutes after the yes is a suspension in red, not one to wait out", () => {
    for (const sw of [{ reason_code: "LATCH_DAY", since: "2026-12-01T14:49:00Z" }, { reason_code: "KILL", since: "2026-12-01T14:58:40Z" }, { reason_code: "KILL", since: null }, { reason_code: "AUTO_MARK_UNREADABLE", since: null }]) {
      const html = state(yes("suspended", "2026-12-01T14:59:00Z", sw));
      const b = badge(html);
      expect([b![1], b![3]!.trim()], JSON.stringify(sw)).toEqual(["bad", "Suspended"]);
      expect(html).toContain("It stays suspended until the cause is fixed and you switch it on again.");
      expect(html).not.toMatch(/Still suspended|still says so|Look again/);
    }
  });

  it("with a report later than the yes, on is on and a suspension long after it is a suspension", () => {
    const on = badge(state(yes("on", AFTER)));
    expect([on![1], on![3]!.trim()]).toEqual(["good", "On"]);
    expect(state(yes("on", AFTER))).toContain("Automatic arming is on.");
    const long = state(read("suspended", {}, KILL));
    expect(long).toContain("because a kill was set. It stays suspended until the cause is fixed and you switch it on again.");
    expect(badge(long)![3]!.trim()).toBe("Suspended");
  });
});

describe("the answer to a yes, as it is drawn", () => {
  const ok = { record: { type: "standing_grant" }, audit: { seq: 12, hash: "00" } };
  const done = (action: "standing_grant" | "standing_revoke", status: number, body: unknown) => ({ ...NO_CALLS, [action]: { sending: false, outcome: standingOutcome(action, status, body), crossed: false } });
  const drawn = (now: Parameters<typeof Results>[0]["now"]) => renderToStaticMarkup(h(Results, { now }));

  it("accepted and audited says in the same line that this alone does not switch it on, and to look again", () => {
    const html = drawn(done("standing_grant", 200, ok));
    expect(html).toContain("Accepted and audited");
    expect(html).toContain(NOT_ON_YET_WORDS);
    expect(html).toMatch(/data-call="standing_grant"[^>]*>.*data-testid="switch-not-on-yet"/);
  });

  it("a refused yes, a withdrawal and a call still on its way do not say it", () => {
    expect(drawn(done("standing_grant", 403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_INVALID"] }))).not.toContain("switch-not-on-yet");
    expect(drawn(done("standing_revoke", 200, { record: { type: "standing_revoke" }, audit: { seq: 13, hash: "00" } }))).not.toContain("switch-not-on-yet");
    expect(drawn({ ...NO_CALLS, standing_grant: { sending: true, outcome: null, crossed: false } })).not.toContain("switch-not-on-yet");
    expect(drawn(NO_CALLS)).not.toContain("switch-not-on-yet");
  });
});
