import "server-only";
import { cache } from "react";
import { apiGet } from "./api";
import { findDenied } from "./denylist";
import { READ_FAILED, standingView, type StandingRead } from "./standing-switch";

/**
 * The standing yes for automatic arming, from `GET /control/state`, asked once per draw. It is a read of its own:
 * the control state every page draws its armed and kill line from (lib/reads.ts) keeps only the fields it knows, and
 * an `auto` that does not fit must never make that line unknown. Here the answer is read leniently (`standingView`):
 * what it does not say is not known. It never throws: a read that fails is a value, drawn as not known.
 */
export const readStanding = cache(async (): Promise<StandingRead> => {
  try {
    const r = await apiGet("/control/state");
    if (!r.ok) return { ok: false, reason: r.reason, view: READ_FAILED };
    if (findDenied(r.data).length > 0) return { ok: false, reason: "invalid", view: READ_FAILED };
    const asOf = typeof r.data === "object" && r.data !== null && typeof (r.data as { as_of?: unknown }).as_of === "string" ? (r.data as { as_of: string }).as_of : null;
    const notServed = typeof r.data === "object" && r.data !== null && !Array.isArray(r.data) && !("auto" in r.data);
    return { ok: true, view: standingView(r.data), asOf, ...(notServed ? { notServed } : {}) };
  } catch {
    return { ok: false, reason: "unavailable", view: READ_FAILED };
  }
});
