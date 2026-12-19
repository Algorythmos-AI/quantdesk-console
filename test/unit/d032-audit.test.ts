import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { envGate } from "@/lib/desk-env";
import { funnel, isFault, LIMIT_CODES } from "@/lib/options-day";
import type { OrderEvent } from "@/lib/types";
import { intentId, orderEvent } from "../fixtures/data";

// The D-032 audit of this PR: a refusal is a Fault unless every one of its codes is a limit doing its job, and the arm
// form offers arming only when the badge would read a current PAPER or LIVE, by the same function.

const NOW = Date.parse("2026-12-07T16:00:00Z");
const DAY = "2026-12-07";
const id = intentId("options_clone", NOW, 7);
const refused = (codes: string[]) =>
  funnel([orderEvent("options_clone", NOW - 3_600_000, 1, 7, { seq: 2, event: "rejected", client_order_id: `${id}-e1`, reason_code: codes[0] ?? null, ...(codes.length ? { reason_codes: codes } : {}) }) as unknown as OrderEvent], DAY).refusals[0]!;

describe("a refusal's Fault mark: only the explained limit codes are not faults", () => {
  it("the limit list is the 21 explained refusal codes (research 44cd3db), and nothing else", () => {
    expect([...LIMIT_CODES].sort()).toEqual(
      ["ALREADY_HELD", "ARM_EXPIRED", "ARM_NOT_STARTED", "CONCENTRATION", "DISARMED_LATCH", "EXPIRY_NO_OPENINGS", "KILL_2", "KILL_3", "LATCH_CORRELATED", "LATCH_DAY", "LATCH_ENGINE", "LATCH_STOP_SLIPPAGE", "LATCH_WEEK", "MARGIN_DEFICIT", "MAX_POSITIONS", "NOT_ARMED", "OUTSIDE_ENTRY_WINDOW", "PRICE_COLLAR", "QUOTE_CROSSED_OR_LOCKED", "SIZE_ZERO", "SPREAD_TOO_WIDE"].sort(),
    );
  });

  it("MAX_POSITIONS is a limit, not a fault", () => {
    expect(isFault("MAX_POSITIONS")).toBe(false);
    expect(refused(["MAX_POSITIONS"]).fault).toBe(false);
  });

  it.each(["ENV_MISMATCH", "ACCOUNT_MISMATCH", "ACCOUNT_DENYLISTED", "ACCOUNT_IS_PAPER", "ACCOUNT_NOT_PAPER", "ACCOUNT_UNVERIFIED", "ACCOUNT_FACTS_MISMATCH", "QUOTE_MISSING", "OWNER", "LATCH_UNREADABLE", "SOMETHING_NEW_FROM_EXECUTION"])("%s is a fault", (code) => {
    expect(isFault(code)).toBe(true);
    expect(refused([code]).fault).toBe(true);
  });

  it("one fault code among limits marks the row; a refusal with no code at all is a fault too", () => {
    expect(refused(["DISARMED_LATCH", "ENV_MISMATCH"]).fault).toBe(true);
    expect(refused(["SIZE_ZERO", "MAX_POSITIONS"]).fault).toBe(false);
    expect(refused([]).fault).toBe(true);
  });
});

describe("arming is offered only on a current PAPER or LIVE, by the badge's own function", () => {
  it("a current paper or live view may arm; unknown, a late snapshot or a draw no longer current may not", () => {
    expect(envGate({ env: "paper", late: false }, false)).toEqual({ env: "paper", late: false, armable: true });
    expect(envGate({ env: "live", late: false }, false)).toEqual({ env: "live", late: false, armable: true });
    expect(envGate({ env: "paper", late: true }, false)).toEqual({ env: "paper", late: true, armable: false });
    expect(envGate({ env: "paper", late: false }, true)).toEqual({ env: "paper", late: true, armable: false });
    expect(envGate({ env: "unknown", late: false }, false)).toEqual({ env: "unknown", late: false, armable: false });
    expect(envGate(null, false)).toEqual({ env: "unknown", late: false, armable: false });
  });

  it("the badge and the arm form both decide by envGate", () => {
    const src = (f: string) => readFileSync(join(__dirname, "../../src/components/client", f), "utf8");
    expect(src("env-badge.tsx")).toMatch(/envGate\(/);
    expect(src("control-bar.tsx")).toMatch(/envGate\([^)]*listsLate\)/);
  });
});
