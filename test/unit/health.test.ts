import { describe, expect, it } from "vitest";
import { allClear, apiFailingCodes, apiShownStatus, checkReading, overallShownStatus, shownStatus, checksTally, failingCodes, unlistedChecks } from "@/lib/health";
import { parseHealth } from "@/lib/reads";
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

describe("Host's count of checks: every check the heartbeat sends, not only the ones Host names (rule 7)", () => {
  const ok = (name: string) => ({ name, status: "ok" as const, code: null });
  it("counts a failing check Host does not name, so a degraded service is never all OK", () => {
    const s = svc({ service: "execution", status: "degraded", code: "PAGE_LOST", checks: [ok("journal"), ok("lease"), { name: "pager", status: "degraded", code: "PAGE_LOST" }] });
    expect(checksTally(s, ["journal", "lease"])).toEqual({ ok: 2, unknown: 0, missing: 0, total: 3 });
    expect(unlistedChecks(s, ["journal", "lease"])).toEqual([{ name: "pager", reading: { kind: "sent", status: "degraded", code: "PAGE_LOST" } }]);
  });
  it("counts an unnamed check that reads OK without drawing it, and a named one that is missing as not OK", () => {
    const s = svc({ status: "ok", code: null, checks: [ok("journal"), ok("route_bars")] });
    expect(checksTally(s, ["journal", "lease"])).toEqual({ ok: 2, unknown: 0, missing: 1, total: 3 });
    expect(unlistedChecks(s, ["journal", "lease"])).toEqual([]);
  });
  it("draws every unnamed check of a heartbeat that is not current as not known", () => {
    const s = svc({ status: "down", code: "STALE", checks: [ok("journal"), ok("pager")] });
    expect(checksTally(s, ["journal"])).toEqual({ ok: 0, unknown: 2, missing: 0, total: 2 });
    expect(unlistedChecks(s, ["journal"]).map((c) => c.reading.kind)).toEqual(["unknown"]);
  });
  it("never reads a service whose own status is not ok as all OK, even when every check it sent is ok", () => {
    expect(allClear(svc({ status: "degraded", code: null, checks: [ok("journal")] }), ["journal"])).toBe(false);
    expect(allClear(svc({ status: "ok", code: null, checks: [ok("journal")] }), ["journal"])).toBe(true);
    expect(allClear(svc({ status: "ok", code: null, checks: [ok("journal")] }), ["journal", "lease"])).toBe(false);
  });
});

describe("audit follow-ups on Host's count (rule 7)", () => {
  const ok = (name: string) => ({ name, status: "ok" as const, code: null });
  it("keeps a check whose status is not a word the console knows, as Unknown status, never dropped", () => {
    const h = {
      as_of: "2026-12-01T15:00:00Z",
      status: "degraded",
      api: { status: "ok", contracts_sha256: "x", checks: [] },
      services: [{ service: "execution", status: "degraded", code: null, expected: true, age_s: 1, version: "0.1.0", checks: [{ name: "journal", status: "ok", code: null }, { name: "pager", status: "stale", code: "PAGE_LOST" }] }],
    };
    const svc = parseHealth(h)!.services[0]!;
    expect(svc.checks).toEqual([{ name: "journal", status: "ok", code: null }, { name: "pager", status: "unknown", code: "PAGE_LOST" }]);
    expect(checksTally(svc, ["journal"])).toEqual({ ok: 1, unknown: 0, missing: 0, total: 2 });
    expect(unlistedChecks(svc, ["journal"])).toEqual([{ name: "pager", reading: { kind: "sent", status: "unknown", code: "PAGE_LOST" } }]);
    expect(failingCodes(svc)).toContain("PAGE_LOST");
    expect(allClear(svc, ["journal"])).toBe(false);
  });
  it("reads the worst of a check name sent twice, not the first", () => {
    const s = svc({ status: "degraded", code: "PAGE_LOST", checks: [ok("pager"), { name: "pager", status: "degraded", code: "PAGE_LOST" }, ok("journal")] });
    expect(checkReading(s, "pager")).toEqual({ kind: "sent", status: "degraded", code: "PAGE_LOST" });
    expect(checksTally(s, ["journal", "pager"])).toEqual({ ok: 1, unknown: 0, missing: 0, total: 2 });
    const down = svc({ status: "down", code: "X", checks: [{ name: "pager", status: "degraded", code: "A" }, { name: "pager", status: "down", code: "B" }, { name: "pager", status: "unknown" as never, code: "C" }] });
    expect(checkReading(down, "pager")).toEqual({ kind: "sent", status: "down", code: "B" });
  });
  it("keeps a check entry with no name as an unnamed check with Unknown status, counted as not OK", () => {
    const h = {
      as_of: "2026-12-01T15:00:00Z",
      status: "ok",
      api: { status: "ok", contracts_sha256: "x", checks: [] },
      services: [{ service: "execution", status: "ok", code: null, expected: true, age_s: 1, version: "0.1.0", checks: [{ name: "journal", status: "ok", code: null }, { status: "ok", code: null }, "junk", { name: "", status: "down", code: "X" }] }],
    };
    const svc = parseHealth(h)!.services[0]!;
    expect(svc.checks).toEqual([
      { name: "journal", status: "ok", code: null },
      { name: "unnamed_check_1", status: "unknown", code: null },
      { name: "unnamed_check_2", status: "unknown", code: null },
      { name: "unnamed_check_3", status: "unknown", code: "X" },
    ]);
    expect(checksTally(svc, ["journal"])).toEqual({ ok: 1, unknown: 0, missing: 0, total: 4 });
    expect(unlistedChecks(svc, ["journal"]).map((u) => u.reading)).toEqual([
      { kind: "sent", status: "unknown", code: null },
      { kind: "sent", status: "unknown", code: null },
      { kind: "sent", status: "unknown", code: "X" },
    ]);
    expect(allClear(svc, ["journal"])).toBe(false);
  });
  it("keeps the api's own checks with an unknown status or no name, as Unknown, never dropped", () => {
    const h = {
      as_of: "2026-12-01T15:00:00Z",
      status: "ok",
      api: { status: "ok", contracts_sha256: "x", checks: [{ name: "db", status: "ok", code: null, observed_at: "2026-12-01T15:00:00Z" }, { name: "pager", status: "stale", code: "PAGE_LOST", observed_at: "2026-12-01T15:00:00Z" }, { status: "ok" }] },
      services: [],
    };
    const api = parseHealth(h)!.api;
    expect(api.checks).toEqual([
      { name: "db", status: "ok", code: null, observed_at: "2026-12-01T15:00:00Z" },
      { name: "pager", status: "unknown", code: "PAGE_LOST", observed_at: "2026-12-01T15:00:00Z" },
      { name: "unnamed_check_1", status: "unknown", code: null, observed_at: "" },
    ]);
    expect(apiFailingCodes(api)).toEqual(["PAGE_LOST", "unnamed_check_1"]);
    expect(apiShownStatus(api)).toBe("unknown");
    expect(apiShownStatus({ status: "ok", checks: [{ status: "ok" as const }] })).toBe("ok");
    expect(apiShownStatus({ status: "degraded", checks: [{ status: "unknown" as const }] })).toBe("unknown");
  });
  it("folds every app's checks into its badge and the overall word: never OK over a check that is not", () => {
    const h = {
      as_of: "2026-12-01T15:00:00Z",
      status: "ok",
      api: { status: "ok", contracts_sha256: "x", checks: [{ name: "db", status: "ok", code: null, observed_at: "2026-12-01T15:00:00Z" }] },
      services: [
        { service: "market-data", status: "ok", code: null, expected: true, age_s: 1, version: "0.1.0", checks: [{ name: "tape", status: "ok", code: null }] },
        { service: "execution", status: "ok", code: null, expected: true, age_s: 1, version: "0.1.0", checks: [{ name: "journal", status: "ok", code: null }, { status: "ok" }] },
      ],
    };
    const v = parseHealth(h)!;
    expect(shownStatus(v.services[0]!)).toBe("ok");
    expect(shownStatus(v.services[1]!)).toBe("unknown");
    expect(failingCodes(v.services[1]!)).toEqual(["unnamed_check_1"]);
    expect(overallShownStatus(v)).toBe("unknown");
    expect(shownStatus({ status: "ok", checks: [{ status: "degraded" }] })).toBe("degraded");
    expect(shownStatus({ status: "degraded", checks: [{ status: "down" }] })).toBe("down");
    expect(shownStatus({ status: "down", checks: [{ status: "ok" }] })).toBe("down");
    expect(overallShownStatus({ ...v, services: [v.services[0]!] })).toBe("ok");
    expect(overallShownStatus({ ...v, services: [v.services[0]!], api: { status: "ok", checks: [{ status: "degraded" }] } })).toBe("degraded");
  });
});
