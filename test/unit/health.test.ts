import { describe, expect, it } from "vitest";
import { apiFailingCodes, failingCodes } from "@/lib/health";
import type { HealthService } from "@/lib/types";

const svc = (over: Partial<HealthService> = {}): HealthService => ({
  service: "market-data",
  status: "degraded",
  code: "CALENDAR_UNREACHABLE",
  expected: true,
  age_s: 5,
  version: "0.1.0",
  ...over,
});

describe("failing checks", () => {
  it("names every check that is not ok, not only the first (2026-12-09: tape rows dropped behind a down calendar)", () => {
    const s = svc({
      checks: [
        { name: "stream_sip", status: "ok", code: null },
        { name: "calendar", status: "down", code: "CALENDAR_UNREACHABLE" },
        { name: "recording_window", status: "degraded", code: "FIXED_WINDOW_0400_2000" },
        { name: "tape", status: "degraded", code: "TAPE_ROWS_DROPPED" },
      ],
    });
    expect(failingCodes(s)).toEqual(["CALENDAR_UNREACHABLE", "FIXED_WINDOW_0400_2000", "TAPE_ROWS_DROPPED"]);
  });

  it("puts a down check ahead of a degraded one whatever the order sent", () => {
    const s = svc({
      status: "down",
      code: "TAPE_WRITE_FAILED",
      checks: [
        { name: "budget", status: "degraded", code: "BUDGET_HALVED" },
        { name: "tape", status: "down", code: "TAPE_WRITE_FAILED" },
      ],
    });
    expect(failingCodes(s)).toEqual(["TAPE_WRITE_FAILED", "BUDGET_HALVED"]);
  });

  it("falls back to the summary code when no checks are sent, and to the check name when a check has no code", () => {
    expect(failingCodes(svc())).toEqual(["CALENDAR_UNREACHABLE"]);
    expect(failingCodes(svc({ code: null, checks: [{ name: "halts", status: "degraded", code: null }] }))).toEqual(["halts"]);
  });

  it("says nothing for a service that is ok", () => {
    expect(failingCodes(svc({ status: "ok", code: null, checks: [{ name: "tape", status: "ok", code: null }] }))).toEqual([]);
  });

  it("names every api check that is not ok, and none when the api is ok", () => {
    const checks = [
      { name: "db", status: "ok" as const, code: null },
      { name: "jwks", status: "degraded" as const, code: "JWKS_STALE" },
      { name: "migrations", status: "down" as const, code: "DB_AHEAD_OF_IMAGE" },
    ];
    expect(apiFailingCodes({ status: "down", checks })).toEqual(["DB_AHEAD_OF_IMAGE", "JWKS_STALE"]);
    expect(apiFailingCodes({ status: "ok", checks: [checks[0]!] })).toEqual([]);
  });
});
