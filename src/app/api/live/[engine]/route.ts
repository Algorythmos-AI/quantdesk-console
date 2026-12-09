import { readLive } from "@/lib/live-read";
import { fromOwnPage } from "@/lib/same-origin";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "content-type": "application/json" };
const refuse = (status: number, code: string) => new Response(JSON.stringify({ error: code, codes: [code] }), { status, headers: NO_STORE });
/** core's engine name. */
const ENGINE = /^[a-z][a-z0-9_]{1,23}$/;

/**
 * GET /api/live/<engine>: one engine's order events of today and its positions, read from the api now, for the page
 * that is already open (components/client/live-store.tsx). It is what the page's own draw hands the browser, read
 * again between two draws, so a change is on screen without the whole page being drawn again. It answers 200 with each
 * read's outcome inside it: a read that failed is said there, never as an empty list. Only the console's own pages
 * may ask (lib/same-origin.ts), and nothing is asked of the api for anyone else.
 */
export async function GET(req: Request, ctx: { params: Promise<{ engine: string }> }): Promise<Response> {
  const { engine } = await ctx.params;
  if (!ENGINE.test(engine)) return refuse(404, "NOT_FOUND");
  if (!fromOwnPage(req.headers)) return refuse(403, "CROSS_SITE");
  // `?part=snapshot`: the page shows the engine's positions and not its order events, so they are not read.
  const withOrders = new URL(req.url).searchParams.get("part") !== "snapshot";
  return new Response(JSON.stringify(await readLive(engine, withOrders, req.signal)), { status: 200, headers: NO_STORE });
}
