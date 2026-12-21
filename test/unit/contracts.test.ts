import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import { bundleDigest, drift, fileHashes } from "../../scripts/contracts-hash.mjs";
import { buildFixtures, engineState } from "../fixtures/data";

const dir = join(process.cwd(), "contracts");

describe("vendored contracts", () => {
  it("match their lock, and the bundle digest reproduces the lock's", () => {
    expect(drift()).toEqual([]);
    const lock = JSON.parse(readFileSync(join(dir, "contracts.lock.json"), "utf8"));
    expect(bundleDigest(fileHashes())).toBe(lock.bundle_sha256);
  });
  it("are the commit CORE_SHA names", () => {
    const sha = readFileSync(join(process.cwd(), "CORE_SHA"), "utf8").trim();
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(readFileSync(join(dir, "VENDORED_FROM"), "utf8")).toContain(sha);
  });
  it("catch a changed file", () => {
    const files = fileHashes();
    const tampered = { ...files, "snapshot.schema.json": "0".repeat(64) };
    expect(bundleDigest(tampered)).not.toBe(bundleDigest(files));
  });
});

describe("the seeded fixtures fit the contracts", () => {
  const ajv = new Ajv2020({ strict: false });
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".schema.json"))) ajv.addSchema(JSON.parse(readFileSync(join(dir, f), "utf8")));
  const get = (name: string, frag = "") => {
    const v = ajv.getSchema(`https://schemas.algorythmos.com/quantdesk/${name}.schema.json${frag}`);
    if (!v) throw new Error(name);
    return v;
  };
  const fx = buildFixtures(Date.UTC(2026, 11, 1, 15, 0, 0));

  it("order events", () => {
    const v = get("order_event");
    for (const o of fx.orders) {
      expect(v(o.event), JSON.stringify(v.errors)).toBe(true);
    }
  });
  it("the options edition", () => {
    const v = get("ingest_options_edition");
    const e = (fx.edition as { edition: unknown }).edition;
    expect(v(e), JSON.stringify(v.errors)).toBe(true);
  });
  it("engine states, whole snapshots and the arm record", () => {
    const es = get("snapshot", "#/$defs/engine_state");
    for (const e of ["gap_hunter", "options_clone"]) expect(es(engineState(e)), JSON.stringify(es.errors)).toBe(true);
    const snap = get("snapshot");
    const doc = { schema: "quantdesk/snapshot@2", env: "live", as_of: "2026-12-01T15:00:00Z", account_ref: "live-main", armed: true, arm_expires_at: "2026-12-01T20:00:00Z", kill_state: 0, engines: [engineState("gap_hunter")] };
    expect(snap(doc), JSON.stringify(snap.errors)).toBe(true);
    // For one release (core 0.4.0) an old execution's @1, without env, against its own frozen contract.
    const v1 = get("snapshot_v1");
    const old: Record<string, unknown> = { ...doc, schema: "quantdesk/snapshot@1" };
    delete old.env;
    expect(v1(old), JSON.stringify(v1.errors)).toBe(true);
    const ctl = get("control");
    const arm = (fx.control as { arms: { record: unknown }[] }).arms[0]!.record;
    expect(ctl(arm), JSON.stringify(ctl.errors)).toBe(true);
  });
});
