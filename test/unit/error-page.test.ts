import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import ErrorPage from "@/app/error";
import GlobalError from "@/app/global-error";
import { ControlBar } from "@/components/client/control-bar";
import { clearControlLists, ControlBarHost, controlListsNow, setControlLists } from "@/components/client/control-bar-host";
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

describe("the owner controls before any list has been read", () => {
  beforeEach(() => clearControlLists());

  it("are drawn in full with no account, the desk's own engines and no delivery list", () => {
    const html = renderToStaticMarkup(createElement(ControlBarHost));
    for (const name of ["Kill 1", "Kill 2", "Kill 3", "Disarm"]) expect(html).toContain(name);
    expect(html).not.toContain('data-testid="deliveries"');
    expect(html).not.toContain('data-testid="lists-late"');
  });
});

describe("the lists the owner controls offer, and the draw they came from", () => {
  beforeEach(() => clearControlLists());
  const lists = { accounts: ["live-main"], engines: ["options_clone"], deliveries: [{ id: "dlv-20261201-0001", qty: 100, kind: "exercise" as const, date: "2026-12-01", closed: false }] };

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
    for (const kill of [/Kill 1/, /Kill 2/, /Kill 3/, />Disarm</, /Close delivery…/]) expect(buttonOf(html, kill)).not.toMatch(/ disabled=""/);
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
