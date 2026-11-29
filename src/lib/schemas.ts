import Ajv2020 from "ajv/dist/2020";
import orderEventSchema from "@contracts/order_event.schema.json";
import optionsEditionSchema from "@contracts/ingest_options_edition.schema.json";
import snapshotSchema from "@contracts/snapshot.schema.json";
import type { OrderEvent } from "@/gen/order_event";
import type { EngineState } from "@/gen/snapshot";

// The contracts are the vendored core bundle; every value the api sends is checked against them before a page draws it.
const ajv = new Ajv2020({ strict: false, allErrors: false });
ajv.addSchema(snapshotSchema);

const editionCheck = ajv.compile(optionsEditionSchema);
const orderEventCheck = ajv.compile<OrderEvent>(orderEventSchema);
const engineStateCheck = ajv.getSchema<EngineState>(`${snapshotSchema.$id}#/$defs/engine_state`);
if (!engineStateCheck) throw new Error("engine_state is missing from the snapshot contract");

export const isOrderEvent = (v: unknown): v is OrderEvent => orderEventCheck(v) === true;
export const isEngineState = (v: unknown): v is EngineState => engineStateCheck(v) === true;

/** An options edition as the routine sends it (the vendored ingest contract). */
export const isEditionDoc = (v: unknown): boolean => editionCheck(v) === true;
