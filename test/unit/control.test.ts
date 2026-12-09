import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/control/[action]/route";
import { checkOrigin, forwardHeaders, isRefusal } from "@/lib/control";

const H = (o: Record<string, string>) => new Headers(o);
const good = { origin: "https://desk.example", host: "desk.example", "x-qd-console": "1", "content-type": "application/json", "cf-access-jwt-assertion": "jwt.value" };

describe("control forwarding", () => {
  it("accepts only the console's own origin and its own marker", () => {
    expect(checkOrigin(H(good))).toBeNull();
    expect(checkOrigin(H({ ...good, origin: "https://evil.example" }))).toMatchObject({ code: "BAD_ORIGIN" });
    expect(checkOrigin(H({ ...good, origin: "" }))).toMatchObject({ code: "BAD_ORIGIN" });
    expect(checkOrigin(H({ ...good, "x-qd-console": "" }))).toMatchObject({ code: "BAD_REQUEST" });
    expect(checkOrigin(H({ ...good, "content-type": "text/plain" }))).toMatchObject({ status: 415 });
    expect(checkOrigin(H({ ...good, origin: "https://desk.example", host: "other", "x-forwarded-host": "desk.example" }))).toBeNull();
  });
  it("forwards the Access token, and the step-up only on arm and kill_clear, and never a machine header", () => {
    const h = forwardHeaders(H({ ...good, "x-qd-step-up": "123456", "x-qd-key-id": "console", "x-qd-timestamp": "1", "x-qd-signature": "sha256=x" }), "arm");
    expect(isRefusal(h)).toBe(false);
    const f = h as Headers;
    expect(f.get("cf-access-jwt-assertion")).toBe("jwt.value");
    expect(f.get("x-qd-step-up")).toBe("123456");
    for (const m of ["x-qd-key-id", "x-qd-timestamp", "x-qd-signature"]) expect(f.has(m)).toBe(false);
    expect((forwardHeaders(H({ ...good, "x-qd-step-up": "123456" }), "kill_clear") as Headers).get("x-qd-step-up")).toBe("123456");
    for (const a of ["kill", "disarm", "close_delivery"] as const) expect((forwardHeaders(H({ ...good, "x-qd-step-up": "123456" }), a) as Headers).has("x-qd-step-up")).toBe(false);
  });
  it("refuses with no Access token", () => {
    const { "cf-access-jwt-assertion": _drop, ...rest } = good;
    void _drop;
    expect(forwardHeaders(H(rest), "kill")).toMatchObject({ status: 401 });
  });
});

describe("control route", () => {
  afterEach(() => vi.unstubAllGlobals());
  const call = (action: string, headers: Record<string, string>, body = "{}") =>
    POST(new Request(`https://desk.example/api/control/${action}`, { method: "POST", headers, body }), { params: Promise.resolve({ action }) });

  it("relays the api's answer, status and audit entry as they came", async () => {
    process.env.QD_API_URL = "http://api.test:8000";
    const seen: { url: string; headers: Headers }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Headers });
      return new Response(JSON.stringify({ record: {}, audit: null }), { status: 200 });
    });
    const res = await call("kill", good, JSON.stringify({ scope: "root", state: 1 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ record: {}, audit: null });
    expect(seen[0]!.url).toBe("http://api.test:8000/control/kill");
    expect(seen[0]!.headers.get("cf-access-jwt-assertion")).toBe("jwt.value");
    expect(seen[0]!.headers.has("x-qd-signature")).toBe(false);
  });
  it("relays a refusal unchanged", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "STEP_UP_REFUSED", codes: ["STEP_UP_INVALID"] }), { status: 403 }));
    const res = await call("arm", { ...good, "x-qd-step-up": "000000" });
    expect(res.status).toBe(403);
    expect((await res.json()).codes).toEqual(["STEP_UP_INVALID"]);
  });
  it("refuses an unknown action, a foreign origin and a missing token before any call", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect((await call("flatten_all", good)).status).toBe(404);
    expect((await call("kill", { ...good, origin: "https://evil.example" })).status).toBe(403);
    const { "cf-access-jwt-assertion": _d, ...rest } = good;
    void _d;
    expect((await call("kill", rest)).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it("says the call is not confirmed when the api cannot be reached", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("down");
    });
    const res = await call("kill", good);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("API_UNREACHABLE");
  });
  it("says the api gave no answer, and not that it was not reached, when its own wait ran out", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    const res = await call("kill", good);
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: "API_NO_ANSWER", codes: ["API_NO_ANSWER"] });
  });
});
