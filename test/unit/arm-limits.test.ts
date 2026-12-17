import { describe, expect, it } from "vitest";
import { armProblems, type ArmFigures } from "@/lib/control-form";

// quantdesk-api #28 refuses an arming with any listed budget, loss limit or gross limit below US$1, or fewer than one
// position (ARM_ZERO_LIMIT). The form says so before its review, so the owner never types a step-up code for an
// arming the api will refuse. An engine left empty is not sent, so it is never refused here.

const ok: ArmFigures = {
  account: "live-main",
  budgets: [{ engine: "options_clone", usd: 70 }],
  per_trade_max_loss_usd: 5,
  per_day_max_loss_usd: 15,
  per_week_max_loss_usd: 30,
  max_positions: 2,
  max_gross_usd: 120,
  hours: 6,
};

describe("the arm form refuses what the api refuses as ARM_ZERO_LIMIT", () => {
  it("lets a complete arming through, at US$1 and one position too", () => {
    expect(armProblems(ok)).toEqual([]);
    expect(armProblems({ ...ok, budgets: [{ engine: "options_clone", usd: 1 }], per_trade_max_loss_usd: 1, per_day_max_loss_usd: 1, per_week_max_loss_usd: 1, max_gross_usd: 1, max_positions: 1 })).toEqual([]);
  });

  it("refuses a listed budget of 0 or under US$1, naming the engine", () => {
    for (const usd of [0, 0.5, 0.99]) {
      expect(armProblems({ ...ok, budgets: [{ engine: "options_clone", usd }] })).toEqual(["The budget for options clone must be at least US$1.00: the api refuses a zero or anything under US$1 (ARM_ZERO_LIMIT). Leave it empty to not arm that engine."]);
    }
  });

  it("refuses each dollar limit of 0 or under US$1", () => {
    for (const [k, words] of [["per_trade_max_loss_usd", "per trade"], ["per_day_max_loss_usd", "per day"], ["per_week_max_loss_usd", "per week"], ["max_gross_usd", "gross"]] as const) {
      expect(armProblems({ ...ok, [k]: 0 })).toEqual([`The ${words} limit must be at least US$1.00: the api refuses a zero or anything under US$1 (ARM_ZERO_LIMIT).`]);
      expect(armProblems({ ...ok, [k]: 0.5 })).toHaveLength(1);
    }
  });

  it("refuses fewer than one position", () => {
    expect(armProblems({ ...ok, max_positions: 0 })).toEqual(["The most positions must be at least 1: the api refuses an arming with none (ARM_ZERO_LIMIT)."]);
  });

  it("still asks for a figure where none is given, never fills one in", () => {
    expect(armProblems({ ...ok, per_day_max_loss_usd: NaN })).toEqual(["Give the per day limit in dollars."]);
    expect(armProblems({ ...ok, budgets: [] })).toEqual(["Give every engine you arm a budget in dollars."]);
    expect(armProblems({ ...ok, max_positions: NaN })).toEqual(["Give the most positions as a whole number."]);
  });
});
