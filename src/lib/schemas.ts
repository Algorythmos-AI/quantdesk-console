import Ajv2020 from "ajv/dist/2020";
import orderEventSchema from "@contracts/order_event.schema.json";
import optionsEditionSchema from "@contracts/ingest_options_edition.schema.json";
import radarSchema from "@contracts/ingest_radar.schema.json";
import snapshotSchema from "@contracts/snapshot.schema.json";
import snapshotV1Schema from "@contracts/snapshot_v1.schema.json";
import calendarSchema from "@contracts/calendar.schema.json";
import type { MarketCalendar as Calendar } from "@/gen/calendar";
import type { PreMarketRadarEditionPublishedByTheStocksdeltaRadarAfterEachRun as RadarDoc } from "@/gen/ingest_radar";
import type { OrderEvent } from "@/gen/order_event";
import type { AccountRef, Delivery, DeskSnapshot, EngineState } from "@/gen/snapshot";
import type { DeskSnapshot as DeskSnapshotV1 } from "@/gen/snapshot_v1";

// The contracts are the vendored core bundle; every value the api sends is checked against them before a page draws it.
const ajv = new Ajv2020({ strict: false, allErrors: false });
ajv.addSchema(snapshotSchema);
// For one release (core 0.4.0, D-032) an old execution's snapshot@1, with no env, is read too, against its own contract.
ajv.addSchema(snapshotV1Schema);

const editionCheck = ajv.compile(optionsEditionSchema);
const radarCheck = ajv.compile<RadarDoc>(radarSchema);
const orderEventCheck = ajv.compile<OrderEvent>(orderEventSchema);
const engineStateCheck = ajv.getSchema<EngineState>(`${snapshotSchema.$id}#/$defs/engine_state`);
if (!engineStateCheck) throw new Error("engine_state is missing from the snapshot contract");
const deliveryCheck = ajv.getSchema<Delivery>(`${snapshotSchema.$id}#/$defs/delivery`);
if (!deliveryCheck) throw new Error("delivery is missing from the snapshot contract");
const accountRefCheck = ajv.getSchema<AccountRef>(`${snapshotSchema.$id}#/$defs/account_ref`);
if (!accountRefCheck) throw new Error("account_ref is missing from the snapshot contract");
const calendarCheck = ajv.compile<Calendar>(calendarSchema);
const snapshotCheck = ajv.getSchema<DeskSnapshot>(snapshotSchema.$id);
if (!snapshotCheck) throw new Error("the snapshot contract is missing");
const snapshotV1Check = ajv.getSchema<DeskSnapshotV1>(snapshotV1Schema.$id);
if (!snapshotV1Check) throw new Error("the snapshot@1 contract is missing");

export const isOrderEvent = (v: unknown): v is OrderEvent => orderEventCheck(v) === true;
export const isEngineState = (v: unknown): v is EngineState => engineStateCheck(v) === true;
/**
 * A whole snapshot document, as execution sends it and the api's stream carries it: `quantdesk/snapshot@2` (env
 * required) or, for one release, an old execution's `@1` (no env). Each is held to its own contract.
 */
export const isSnapshotDoc = (v: unknown): v is DeskSnapshot | DeskSnapshotV1 => snapshotCheck(v) === true || snapshotV1Check(v) === true;

// The environment helpers are in env.ts, which imports nothing: the browser's components use them, and this file
// (ajv and every contract) is for the server only. Re-exported here for the server's reads.
export { envWords, snapshotEnv, type Env } from "./env";
/** A delivery as the snapshot carries it: an id, never a symbol. */
export const isDelivery = (v: unknown): v is Delivery => deliveryCheck(v) === true;
/**
 * An account label as core's `$defs/account_ref` allows it (the contract's own pattern, read from the vendored schema,
 * not retyped here): an opaque word such as `live-main`, never a run of four digits and never an account tail. A value
 * that fails is not an account_ref and is never drawn.
 */
export const isAccountRef = (v: unknown): v is AccountRef => typeof v === "string" && accountRefCheck(v) === true;
/** `GET /calendar`: core's calendar@1, every date in the range, a closed day with open and close null. */
export const isCalendarDoc = (v: unknown): v is Calendar => calendarCheck(v) === true;

/** An options edition as the routine sends it (the vendored ingest contract). */
export const isEditionDoc = (v: unknown): boolean => editionCheck(v) === true;
/** A radar edition as the routine sends it (the vendored ingest contract). */
export const isRadarDoc = (v: unknown): v is RadarDoc => radarCheck(v) === true;
