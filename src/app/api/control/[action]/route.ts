import { loadConfig } from "@/lib/config";
import { checkOrigin, forwardHeaders, isAction, isRefusal, MAX_CONTROL_BODY, upstreamFailure } from "@/lib/control";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "content-type": "application/json" };
const refuse = (status: number, code: string) => new Response(JSON.stringify({ error: code, codes: [code] }), { status, headers: NO_STORE });

/**
 * POST /api/control/{arm|disarm|kill|kill_clear|close_delivery|standing_grant|standing_revoke}: the owner's controls. The body and the answer are the api's own
 * (`POST /control/<action>`); the console adds nothing and decides nothing. Whatever the api answers, including a
 * refusal, goes back to the page as it came, so the page can show the audited result.
 */
export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }): Promise<Response> {
  const { action } = await ctx.params;
  if (!isAction(action)) return refuse(404, "NOT_FOUND");
  const bad = checkOrigin(req.headers);
  if (bad) return refuse(bad.status, bad.code);
  const headers = forwardHeaders(req.headers, action);
  if (isRefusal(headers)) return refuse(headers.status, headers.code);
  const declared = req.headers.get("content-length");
  if (declared && Number(declared) > MAX_CONTROL_BODY) return refuse(413, "TOO_LARGE");
  const body = await req.text();
  if (body.length > MAX_CONTROL_BODY) return refuse(413, "TOO_LARGE");
  const cfg = loadConfig();
  if (!/^https?:\/\/[^/]+$/.test(cfg.apiUrl)) return refuse(503, "NOT_CONFIGURED");
  try {
    const res = await fetch(`${cfg.apiUrl}/control/${action}`, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    return new Response(await res.text(), { status: res.status, headers: NO_STORE });
  } catch (e) {
    // The api was not reached, or was reached and did not answer in time. Either way the call may have taken effect:
    // the page says which, and points at the audit log.
    const failed = upstreamFailure(e);
    return refuse(failed.status, failed.code);
  }
}
