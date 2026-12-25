import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REFUSAL_WORDS } from "@/lib/options-day";

// "Trading is off until the owner arms it" reads the same after a session that armed and ended, and after one that never
// armed. The console says what it knows: no arming is in force, or this engine is not armed.
//
// The Live page's card is execution's running check of its journal against the broker. It is named for that, so it is
// never taken for the end-of-day check, which the console does not show.

const SRC = resolve(__dirname, "../../src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

/** What the console writes itself: `src/gen` is generated from the contracts and says what the contracts say. */
const OWN = files(SRC).filter((p) => !p.includes(`${join("src", "gen")}`));

describe("the words for a desk that is not armed", () => {
  it("no page says trading waits for the owner to arm it", () => {
    const hits = OWN.filter((p) => /owner arms|owner has not armed|until you arm/i.test(readFileSync(p, "utf8"))).map((p) => p.slice(SRC.length + 1));
    expect(hits).toEqual([]);
  });

  it("a refused entry on a desk that was not armed says no arming was in force", () => {
    expect(REFUSAL_WORDS.NOT_ARMED).toBe("Not armed: no arming was in force.");
  });
});

describe("an engine that is not armed", () => {
  it("is said of the engine: its row can say not armed while the desk's arming is in force", () => {
    const hero = readFileSync(join(SRC, "lib", "now-state.ts"), "utf8");
    expect(hero).toContain("This engine is not armed to trade. Flat.");
    expect(hero).not.toContain("no arming is in force");
  });
});

describe("the Live page's account check", () => {
  const live = readFileSync(join(SRC, "app", "live", "page.tsx"), "utf8");

  it("is titled Live account check, in the pane and on the card", () => {
    expect(live).toContain('<Pane name="Live account check">');
    expect(live).toMatch(/<CardTitle id="rec-h"[^>]*>Live account check<\/CardTitle>/);
  });

  it("names no pane, card or read Reconcile", () => {
    expect(live).not.toMatch(/name="Reconcile"|>Reconcile<|what="Reconcile/);
  });

  it("has the same name on Host, where the check is listed too", () => {
    expect(readFileSync(join(SRC, "app", "host", "page.tsx"), "utf8")).toContain('{ name: "reconcile", label: "Live account check" }');
  });

  it("has the same name where the strip of clean sessions says what it leaves out", () => {
    const strip = readFileSync(join(SRC, "components", "desk-parts.tsx"), "utf8");
    expect(strip).toContain("The live account check and latch checks are not part of this strip.");
    expect(strip).not.toContain("Reconcile");
  });

  it("says the end-of-day check is separate and not shown", () => {
    expect(live).toContain("The end-of-day check is separate and is not shown here.");
  });
});
