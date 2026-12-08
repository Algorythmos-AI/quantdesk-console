import Ajv2020 from "ajv/dist/2020";
import orderEventSchema from "@contracts/order_event.schema.json";
import optionsEditionSchema from "@contracts/ingest_options_edition.schema.json";
import snapshotSchema from "@contracts/snapshot.schema.json";
import calendarSchema from "@contracts/calendar.schema.json";
import type { MarketCalendar as Calendar } from "@/gen/calendar";
import type { OrderEvent } from "@/gen/order_event";
import type { AccountRef, Delivery, DeskSnapshot, EngineState } from "@/gen/snapshot";

// The contracts are the vendored core bundle; every value the api sends is checked against them before a page draws it.
const ajv = new Ajv2020({ strict: false, allErrors: false });
ajv.addSchema(snapshotSchema);

const editionCheck = ajv.compile(optionsEditionSchema);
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

export const isOrderEvent = (v: unknown): v is OrderEvent => orderEventCheck(v) === true;
export const isEngineState = (v: unknown): v is EngineState => engineStateCheck(v) === true;
/** A whole snapshot document, as execution sends it and the api's stream carries it. */
export const isSnapshotDoc = (v: unknown): v is DeskSnapshot => snapshotCheck(v) === true;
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
