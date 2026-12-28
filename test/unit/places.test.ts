import { describe, expect, it } from "vitest";
import { activeHref, GROUPS, NAV } from "@/components/client/nav-tabs";

// The menu has five places. Every page the console ever had is under one of them.
const OLD_PAGES = ["/options", "/live", "/switch", "/risk", "/calendar", "/readiness", "/trades", "/tca", "/drift", "/research", "/operations", "/host", "/engineering", "/gap-hunter"];

describe("the five places", () => {
  it("are Home, Last night, Scorecard, Controls and System, in that order", () => {
    expect([...GROUPS]).toEqual(["Home", "Last night", "Scorecard", "Controls", "System"]);
  });
  it("lead with their first page, and Home is the front address", () => {
    expect(GROUPS.map((g) => NAV.find((n) => n.group === g)!.href)).toEqual(["/", "/last-night", "/trades", "/switch", "/operations"]);
  });
  it("hold every page there was, each once and at its address", () => {
    const hrefs = NAV.map((n) => n.href as string);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const p of OLD_PAGES) expect(hrefs, p).toContain(p);
    expect(hrefs).toContain("/today");
  });
  it("put what can stop trading under Controls: the switch, the live desk, the safety switches and the limits", () => {
    expect(NAV.filter((n) => n.group === "Controls").map((n) => n.label)).toEqual(["Switch", "Live", "Today", "Risk"]);
  });
  it("keep the radar one tap from Home", () => {
    expect(NAV.filter((n) => n.group === "Home").map((n) => n.href)).toEqual(["/", "/radar"]);
    expect(activeHref(NAV, "/radar")).toBe("/radar");
  });
  it("mark Home on the front address only", () => {
    expect(activeHref(NAV, "/")).toBe("/");
    expect(activeHref(NAV, "/last-night")).toBe("/last-night");
    expect(activeHref(NAV, "/no-such-page")).toBeNull();
  });
});
