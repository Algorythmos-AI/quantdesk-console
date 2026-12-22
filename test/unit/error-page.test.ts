import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import ErrorPage from "@/app/error";
import GlobalError from "@/app/global-error";
import { ControlBar } from "@/components/client/control-bar";
import { beginControlPost, controlCallsNow, controlPosting, dismissControlCall, endControlPost } from "@/components/client/control-outcome";
import { PaneBoundary } from "@/components/client/pane-boundary";
import { Late } from "@/components/pane";

describe("a page that could not be drawn", () => {
  const html = renderToStaticMarkup(createElement(ErrorPage, { error: Object.assign(new Error("boom"), { digest: "d1" }), reset: () => undefined }));

  it("says so, as unknown and not as an all-clear, and does not vouch for the other pages", () => {
    expect(html).toContain("This page could not be drawn");
    expect(html).toContain("this is not an all-clear");
    expect(html).toContain("Reference d1.");
    expect(html).not.toMatch(/other pages are unaffected/i);
  });

  it("still carries the owner controls: every kill and the disarm, with nothing read", () => {
    for (const name of ["Owner controls", "Kill 1", "Kill 2", "Kill 3", "Disarm"]) expect(html).toContain(name);
  });

  it("says it is tried again by itself, and that it stays unknown until then", () => {
    expect(html).toMatch(/tried again by itself about every 10 s/);
    expect(html).toContain("Until then it stays unknown");
  });
});

describe("the last-resort screen, when the frame itself could not be drawn", () => {
  const html = renderToStaticMarkup(createElement(GlobalError, { error: Object.assign(new Error("boom"), { digest: "g1" }), reset: () => undefined }));

  it("says nothing is known and that this is not an all-clear, and no longer says it sent nothing", () => {
    expect(html).toContain("The console could not be drawn");
    expect(html).toContain("This is not an all-clear");
    expect(html).toContain("Reference g1.");
    expect(html).not.toMatch(/sent nothing and changed nothing/);
  });

  it("carries the three kills", () => {
    for (const name of ["Kill 1", "Kill 2", "Kill 3"]) expect(html).toContain(name);
  });

  it("offers no arm, no disarm and no clearing of a kill", () => {
    const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]!);
    // Every button is plain words, so none is missed by the pattern above.
    expect(html.match(/<button/g)).toHaveLength(4);
    expect(buttons).toHaveLength(4);
    for (const b of buttons) expect(b).toMatch(/^(Kill [123] · |Try again$)/);
    expect(html).not.toMatch(/step-up|Clear kill|Close delivery/i);
  });

  it("takes nothing from the layout: no router, no stylesheet class, none of the console's components", () => {
    const src = readFileSync(new URL("../../src/app/global-error.tsx", import.meta.url), "utf8");
    const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(["@/lib/control-form", "@/lib/engines", "react"]);
    expect(html).not.toMatch(/class="/);
    for (const lib of ["control-form", "engines"]) {
      const text = readFileSync(new URL(`../../src/lib/${lib}.ts`, import.meta.url), "utf8");
      expect(text).not.toMatch(/^import /m);
    }
  });
});

// The lists are held by the module itself, so each test takes the module anew: nothing read yet.
type Host = typeof import("@/components/client/control-bar-host");
let host: Host;
const freshHost = async () => {
  vi.resetModules();
  host = await import("@/components/client/control-bar-host");
};

describe("the owner controls before any list has been read", () => {
  beforeEach(freshHost);

  it("are drawn in full with no account, the desk's own engines and no delivery list", () => {
    const html = renderToStaticMarkup(createElement(host.ControlBarHost));
    for (const name of ["Kill 1", "Kill 2", "Kill 3", "Disarm"]) expect(html).toContain(name);
    expect(html).not.toContain('data-testid="deliveries"');
    expect(html).not.toContain('data-testid="lists-late"');
  });
});

describe("the lists the owner controls offer, and the draw they came from", () => {
  beforeEach(freshHost);
  const controlListsNow = () => host.controlListsNow();
  const setControlLists = (...a: Parameters<Host["setControlLists"]>) => host.setControlLists(...a);
  const lists = { accounts: ["live-main"], engines: ["options_clone"], deliveries: [{ id: "dlv-20261201-0001", qty: 100, kind: "exercise" as const, date: "2026-12-01", closed: false }], envs: {} };

  it("hold no stamp before the first read", () => {
    expect(controlListsNow().stamp).toBeNull();
  });
  it("take the stamp of the draw that brought them", () => {
    setControlLists(lists, 1000);
    expect(controlListsNow()).toMatchObject({ stamp: 1000, lists });
  });
  it("move to the stamp of a later draw that brought the same lists: read again is confirmed, not old", () => {
    setControlLists(lists, 1000);
    const before = controlListsNow().lists;
    setControlLists(structuredClone(lists), 2000);
    expect(controlListsNow().stamp).toBe(2000);
    expect(controlListsNow().lists).toBe(before);
  });
  it("are not put back by a draw older than the one held", () => {
    setControlLists(lists, 2000);
    setControlLists({ ...lists, accounts: [] }, 1000);
    expect(controlListsNow()).toMatchObject({ stamp: 2000, lists });
  });

  const bar = (late: boolean) => renderToStaticMarkup(createElement(ControlBar, { ...lists, listsLate: late, listsAge: late ? "45 s ago" : null }));
  const buttonOf = (html: string, label: RegExp) => [...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map((m) => m[0]).find((b) => label.test(b))!;

  it("while they are current, a listed delivery has its Close", () => {
    const html = bar(false);
    expect(buttonOf(html, /Close delivery dlv-/)).not.toMatch(/ disabled=""/);
    expect(html).not.toContain('data-testid="lists-late"');
  });
  it("when they are late, the bar says so with their age, a listed delivery cannot be closed from its row, and every kill stays", () => {
    const html = bar(true);
    expect(html).toContain('data-testid="lists-late"');
    expect(html).toContain("45 s ago");
    expect(buttonOf(html, /Close delivery dlv-/)).toMatch(/ disabled=""/);
    expect(html).toContain("off: this list is late");
    for (const kill of [/Kill 1/, /Kill 2/, /Kill 3/, />Disarm…</, /Close delivery…/]) expect(buttonOf(html, kill)).not.toMatch(/ disabled=""/);
  });
});

describe("the api's answer to a control call", () => {
  const done = { tone: "good" as const, headline: "Done and audited", detail: "Recorded in the audit log as entry 7." };

  it("is held outside the bar, so a bar that is drawn anew still says it, beside the call it answers", () => {
    expect(beginControlPost("kill:1:root", "Kill 1, every engine")).toBe(true);
    expect(renderToStaticMarkup(createElement(ControlBar, { accounts: [], engines: [] }))).toContain("Sending: Kill 1, every engine");
    endControlPost("kill:1:root", done);
    expect(controlCallsNow().map((c) => c.outcome)).toEqual([done]);
    // Two separate draws of the bar, as after the error screen is tried again, and of the error screen itself.
    for (let i = 0; i < 2; i += 1) expect(renderToStaticMarkup(createElement(ControlBar, { accounts: [], engines: [] }))).toContain("Kill 1, every engine: Recorded in the audit log as entry 7.");
    expect(renderToStaticMarkup(createElement(ErrorPage, { error: new Error("boom"), reset: () => undefined }))).toContain("Recorded in the audit log as entry 7.");
  });

  it("a kill is begun while another call is on its way; the same call a second time is not", () => {
    expect(beginControlPost("other", "Disarm")).toBe(true);
    expect(controlPosting()).toBe(true);
    expect(beginControlPost("other", "Arm")).toBe(false);
    expect(beginControlPost("kill:3:root", "Kill 3, every engine")).toBe(true);
    expect(beginControlPost("kill:3:root", "Kill 3, every engine")).toBe(false);
    endControlPost("kill:3:root", done);
    expect(controlPosting()).toBe(true); // the disarm is still out
    const html = renderToStaticMarkup(createElement(ControlBar, { accounts: [], engines: [] }));
    expect(html).toContain("Sending: Disarm");
    expect(html).toContain("Kill 3, every engine: Recorded in the audit log as entry 7.");
    // No kill button is off while a call is out.
    const buttons = [...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map((m) => m[0]);
    for (const kill of [/Kill 1/, /Kill 2/, /Kill 3/]) expect(buttons.find((b) => kill.test(b))).not.toMatch(/ disabled=""/);
    endControlPost("other", { ...done, headline: "Disarmed and audited" });
    expect(controlPosting()).toBe(false);
  });

  it("the browser is asked to hold the page only while a call is out: the listener is added with the first and taken off with the last answer", () => {
    const added: unknown[] = [];
    const removed: unknown[] = [];
    vi.stubGlobal("window", { addEventListener: (name: string, fn: unknown) => added.push([name, fn]), removeEventListener: (name: string, fn: unknown) => removed.push([name, fn]) });
    try {
      expect(controlPosting()).toBe(false);
      expect(beginControlPost("other", "Disarm")).toBe(true);
      expect(added.map((a) => (a as [string])[0])).toEqual(["beforeunload"]);
      expect(beginControlPost("kill:2:root", "Kill 2, every engine")).toBe(true);
      expect(added).toHaveLength(1); // once, not once per call
      // The handler asks while a call is out.
      const handler = (added[0] as [string, (e: { preventDefault: () => void; returnValue?: string }) => void])[1];
      const during = { preventDefault: vi.fn(), returnValue: undefined as string | undefined };
      handler(during);
      expect(during.preventDefault).toHaveBeenCalled();
      endControlPost("kill:2:root", done);
      expect(removed).toHaveLength(0); // the disarm is still out
      endControlPost("other", done);
      expect(removed).toEqual(added); // the same listener, taken off
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a kept kill line is taken off when the owner dismisses it", () => {
    expect(beginControlPost("kill:3:gap_hunter", "Kill 3, gap hunter only")).toBe(true);
    endControlPost("kill:3:gap_hunter", { tone: "warn", headline: "Outcome unknown", detail: "No answer." });
    const html = renderToStaticMarkup(createElement(ControlBar, { accounts: [], engines: [] }));
    expect(html).toContain("Outcome unknown");
    expect(html).toMatch(/<button[^>]*aria-label="Dismiss: Kill 3, gap hunter only"/);
    dismissControlCall("kill:3:gap_hunter");
    expect(controlCallsNow().some((c) => c.key === "kill:3:gap_hunter")).toBe(false);
    expect(renderToStaticMarkup(createElement(ControlBar, { accounts: [], engines: [] }))).not.toContain("Outcome unknown");
  });

  it("no export of the control bar's host exists only for tests", () => {
    const src = readFileSync(new URL("../../src/components/client/control-bar-host.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/clearControlLists/);
  });
});

describe("a small part inside a page's frame", () => {
  it("has a boundary of its own, around its wait, with words that fit inside a title", () => {
    const el = Late({ name: "Freshness", children: "x" }) as ReactElement<{ name: string; inline?: boolean; stamp?: number }>;
    expect(el.type).toBe(PaneBoundary);
    expect(el.props).toMatchObject({ name: "Freshness", inline: true });
    expect(typeof el.props.stamp).toBe("number");
  });
});
