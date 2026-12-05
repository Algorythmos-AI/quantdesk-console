import Ajv2020 from "ajv/dist/2020";
import orderEventSchema from "@contracts/order_event.schema.json";
import optionsEditionSchema from "@contracts/ingest_options_edition.schema.json";
import snapshotSchema from "@contracts/snapshot.schema.json";
import calendarSchema from "@contracts/calendar.schema.json";
import type { MarketCalendar as Calendar } from "@/gen/calendar";
import type { OrderEvent } from "@/gen/order_event";
import type { Delivery, EngineState } from "@/gen/snapshot";

// The contracts are the vendored core bundle; every value the api sends is checked against them before a page draws it.
const ajv = new Ajv2020({ strict: false, allErrors: false });
ajv.addSchema(snapshotSchema);

const editionCheck = ajv.compile(optionsEditionSchema);
const orderEventCheck = ajv.compile<OrderEvent>(orderEventSchema);
const engineStateCheck = ajv.getSchema<EngineState>(`${snapshotSchema.$id}#/$defs/engine_state`);
if (!engineStateCheck) throw new Error("engine_state is missing from the snapshot contract");
const deliveryCheck = ajv.getSchema<Delivery>(`${snapshotSchema.$id}#/$defs/delivery`);
if (!deliveryCheck) throw new Error("delivery is missing from the snapshot contract");
const calendarCheck = ajv.compile<Calendar>(calendarSchema);

export const isOrderEvent = (v: unknown): v is OrderEvent => orderEventCheck(v) === true;
export const isEngineState = (v: unknown): v is EngineState => engineStateCheck(v) === true;
/** A delivery as the snapshot carries it: an id, never a symbol. */
export const isDelivery = (v: unknown): v is Delivery => deliveryCheck(v) === true;
/** `GET /calendar`: core's calendar@1, every date in the range, a closed day with open and close null. */
export const isCalendarDoc = (v: unknown): v is Calendar => calendarCheck(v) === true;

/** An options edition as the routine sends it (the vendored ingest contract). */
export const isEditionDoc = (v: unknown): boolean => editionCheck(v) === true;
