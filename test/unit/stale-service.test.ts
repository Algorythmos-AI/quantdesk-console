import { describe, expect, it } from "vitest";
import { checkReading, checksTally } from "@/lib/health";
import { roomOf } from "@/lib/risk-room";
import type { HealthService, SnapshotRow } from "@/lib/types";
import { engineState } from "../fixtures/data";

// Rule 7: a service whose own status is not ok (STALE, CONTRACT_MISMATCH, down) still carries the checks of its last
// heartbeat; those are not current and are never drawn or counted as OK. A room-left figure from a late snapshot is
// never drawn as current.

const NAMES = ["entitlement", "stream_sip", "calendar"] as const;
const svc = (over: Partial<HealthService> = {}): HealthService => ({
  service: "market-data",
  status: "ok",
  code: null,
  expected: true,
  age_s: 5,
  version: "0.1.0",
  checks: NAMES.map((name) => ({ name, status: "ok" as const, code: null })),
  ...over,
});

describe("a service's checks when the service itself is not ok", () => {
  it("reads each check as sent while the service is ok", () => {
    expect(checkReading(svc(), "calendar")).toEqual({ kind: "sent", status: "ok", code: null });
    expect(checksTally(svc(), NAMES)).toEqual({ ok: 3, unknown: 0, missing: 0, total: 3 });
  });

  it("a STALE service: every check it last sent is not known, and none counts as OK", () => {
    const s = svc({ status: "down", code: "STALE", age_s: 900 });
    for (const n of NAMES) {
      const r = checkReading(s, n);
      expect(r.kind).toBe("unknown");
      expect(r.kind === "unknown" && r.words).toBe("Not known (service down, STALE)");
    }
    expect(checksTally(s, NAMES)).toEqual({ ok: 0, unknown: 3, missing: 0, total: 3 });
  });

  it("a CONTRACT_MISMATCH service: the same", () => {
    const s = svc({ status: "down", code: "CONTRACT_MISMATCH" });
    expect(checkReading(s, "entitlement")).toMatchObject({ kind: "unknown", words: "Not known (service down, CONTRACT_MISMATCH)" });
    expect(checksTally(s, NAMES).ok).toBe(0);
  });

  it("a current heartbeat that says degraded draws each check with its own status: a fault stays red, the rest count OK", () => {
    // health.py: the service's status is its heartbeat's own; only STALE, CONTRACT_MISMATCH and NEVER_REPORTED mean the
    // checks are not current. A fresh heartbeat naming one failing check is a current answer, and is drawn as one.
    const s = svc({ status: "degraded", code: "CALENDAR_UNREACHABLE", checks: [{ name: "calendar", status: "down", code: "CALENDAR_UNREACHABLE" }, { name: "entitlement", status: "ok", code: null }] });
    expect(checkReading(s, "calendar")).toEqual({ kind: "sent", status: "down", code: "CALENDAR_UNREACHABLE" });
    expect(checkReading(s, "entitlement")).toEqual({ kind: "sent", status: "ok", code: null });
    // A check never sent is still "not reported", whatever the service says.
    expect(checkReading(s, "stream_sip")).toEqual({ kind: "missing" });
    expect(checksTally(s, NAMES)).toEqual({ ok: 1, unknown: 0, missing: 1, total: 3 });
  });

  it("a current heartbeat that says down (its own code) is current too: a down reconcile stays Down", () => {
    const s = svc({ service: "execution", status: "down", code: "UNKNOWN_POSITION", checks: [{ name: "reconcile", status: "down", code: "UNKNOWN_POSITION" }] });
    expect(checkReading(s, "reconcile")).toEqual({ kind: "sent", status: "down", code: "UNKNOWN_POSITION" });
  });

  it("only the api's no-current-heartbeat codes make a service's checks not known", () => {
    const stale = svc({ status: "down", code: "STALE" });
    expect(checkReading({ ...stale, status: "down" }, "calendar")).toMatchObject({ kind: "unknown", last: { status: "ok", code: null } });
    expect(checkReading(svc({ status: "down", code: "NEVER_REPORTED" }), "calendar")).toMatchObject({ kind: "unknown", words: "Not known (service down, NEVER_REPORTED)" });
  });
});

const row = (over: Partial<SnapshotRow> = {}): SnapshotRow => ({
  account_ref: "live-main",
  engine: "options_clone",
  as_of: "2026-12-18T16:00:00Z",
  age_s: 3,
  stale: false,
  state: engineState("options_clone") as unknown as SnapshotRow["state"],
  account: { grossUsd: 10.5, brokerPositionCount: 1 },
  env: "live",
  ...over,
});

describe("the room left on Risk judges the age of the rows it counts", () => {
  it("is fresh when every row counted is fresh", () => {
    expect(roomOf({ snaps: [{ rows: [row()], skipped: 0 }], armed: "live-main" }).fresh).toEqual({ state: "fresh", ageS: 3 });
  });

  it("is late when any row counted is late, by its age or by the api's stale flag", () => {
    expect(roomOf({ snaps: [{ rows: [row()], skipped: 0 }, { rows: [row({ engine: "gap_hunter", age_s: 200 })], skipped: 0 }], armed: "live-main" }).fresh?.state).toBe("stopped");
    expect(roomOf({ snaps: [{ rows: [row({ age_s: 10, stale: true })], skipped: 0 }], armed: "live-main" }).fresh).toEqual({ state: "late", ageS: 10 });
  });

  it("a late row of another account does not make the armed account's room late", () => {
    const r = roomOf({ snaps: [{ rows: [row(), row({ account_ref: "live-second", age_s: 500 })], skipped: 0 }], armed: "live-main" });
    expect(r.fresh?.state).toBe("fresh");
  });

  it("has no freshness when no row is counted (the figures are not known)", () => {
    const r = roomOf({ snaps: [{ rows: [], skipped: 0 }], armed: "live-main" });
    expect(r.allKnown).toBe(false);
    expect(r.fresh).toBeNull();
  });
});
