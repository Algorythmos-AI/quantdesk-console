import { MACHINE_HEADERS } from "./sign";

export const CONTROL_ACTIONS = ["arm", "disarm", "kill", "kill_clear", "close_delivery", "standing_grant", "standing_revoke"] as const;
export type ControlAction = (typeof CONTROL_ACTIONS)[number];
export const CONTROL_MARK_HEADER = "x-qd-console";
export const MAX_CONTROL_BODY = 16_384;
/**
 * The calls that open risk: the api wants the owner's one-time code with each. Giving the standing yes for automatic
 * arming is one; withdrawing it is not, so a code is never sent on with a withdrawal.
 */
export const STEP_UP_ACTIONS: readonly ControlAction[] = ["arm", "kill_clear", "standing_grant"];

/**
 * The owner's control calls go through the console's own origin: the browser carries the Cloudflare Access cookie, the
 * edge turns it into `Cf-Access-Jwt-Assertion`, and the route forwards that header (and the one-time step-up code on the calls that take one) to the
 * api. This module decides what may be forwarded. It never forwards a machine-key header: the api refuses any request
 * that carries one on a control route.
 */
export function isAction(a: string): a is ControlAction {
  return (CONTROL_ACTIONS as readonly string[]).includes(a);
}

export type Refusal = { status: number; code: string };

/** Same origin only, and only a call the console's own page makes (a custom header a cross-site form cannot set). */
export function checkOrigin(h: Headers): Refusal | null {
  const origin = h.get("origin");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  let originHost: string | null = null;
  try {
    originHost = origin ? new URL(origin).host : null;
  } catch {
    originHost = null;
  }
  if (!originHost || !host || originHost !== host) return { status: 403, code: "BAD_ORIGIN" };
  if (h.get(CONTROL_MARK_HEADER) !== "1") return { status: 403, code: "BAD_REQUEST" };
  if (!(h.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return { status: 415, code: "BAD_CONTENT_TYPE" };
  return null;
}

/** The only headers sent on to the api. */
export function forwardHeaders(h: Headers, action: ControlAction): Headers | Refusal {
  const jwt = h.get("cf-access-jwt-assertion");
  if (!jwt) return { status: 401, code: "NO_ACCESS_TOKEN" };
  const out = new Headers({ "content-type": "application/json", "cf-access-jwt-assertion": jwt });
  const step = h.get("x-qd-step-up");
  if (STEP_UP_ACTIONS.includes(action) && step) out.set("x-qd-step-up", step);
  for (const m of MACHINE_HEADERS) out.delete(m);
  return out;
}

export const isRefusal = (v: Headers | Refusal): v is Refusal => !(v instanceof Headers);

/**
 * What the route answers when its call to the api threw. A timer that ran out means the api had been reached and did
 * not answer in time (504, API_NO_ANSWER); anything else means it was not reached (502, API_UNREACHABLE). Either way
 * the call may have taken effect.
 */
export function upstreamFailure(e: unknown): Refusal {
  const name = e instanceof Error ? e.name : "";
  return name === "TimeoutError" || name === "AbortError" ? { status: 504, code: "API_NO_ANSWER" } : { status: 502, code: "API_UNREACHABLE" };
}
