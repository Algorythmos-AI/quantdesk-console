import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { apiGet, apiOpen, queryString } from "@/lib/api";
import { sign, signedGetHeaders, MACHINE_HEADERS } from "@/lib/sign";

// Vectors made with quantdesk-core's own publish.sign (SecretStr("vector-key-not-a-secret"), ts 1764421800), so the
// console's signer is proven against the real one and not only against a mock.
const KEY = "vector-key-not-a-secret";
const TS = 1764421800;

function cfgWithKey(key: string | null) {
  const dir = mkdtempSync(join(tmpdir(), "qd-secrets-"));
  if (key !== null) writeFileSync(join(dir, "qd_console_key"), `${key}\n`);
  return { apiUrl: "http://api.test:8000", secretsDir: dir, keyId: "console" };
}

describe("signing", () => {
  it("matches core's publish.sign for a bare path", () => {
    expect(sign("GET /health", KEY, TS)).toBe("sha256=620f9af0593b70860f451d7680ca346cc51737320423523a994758ce693add90");
  });
  it("matches core's publish.sign for a path with a query", () => {
    expect(sign("GET /orders?engine=gap_hunter&limit=5", KEY, TS)).toBe("sha256=5dd1648332bc974f905852260b0e262e6cdad744d8c8a5c7b8a51870638aa5a1");
  });
  it("sends core's three header names", () => {
    const h = signedGetHeaders("/health", "console", KEY, TS);
    expect(Object.keys(h).sort()).toEqual([...MACHINE_HEADERS].sort());
    expect(h["x-qd-key-id"]).toBe("console");
    expect(h["x-qd-timestamp"]).toBe(String(TS));
  });
});

describe("query string", () => {
  it("is sorted, encoded, and empty when there is nothing", () => {
    expect(queryString({ limit: 5, engine: "gap_hunter" })).toBe("?engine=gap_hunter&limit=5");
    expect(queryString({ a: undefined })).toBe("");
    expect(queryString(undefined)).toBe("");
    expect(queryString({ q: "a b&c" })).toBe("?q=a%20b%26c");
  });
});

describe("apiGet", () => {
  it("signs the exact request line it sends, and returns the body", async () => {
    let seen: { url: string; headers: Record<string, string> } | null = null;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string> };
      return new Response(JSON.stringify({ ok: 1 }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await apiGet("/orders", { limit: 5, engine: "gap_hunter" }, { cfg: cfgWithKey(KEY), now: () => TS * 1000, fetchImpl });
    expect(r.ok).toBe(true);
    expect(seen!.url).toBe("http://api.test:8000/orders?engine=gap_hunter&limit=5");
    expect(seen!.headers["x-qd-signature"]).toBe("sha256=5dd1648332bc974f905852260b0e262e6cdad744d8c8a5c7b8a51870638aa5a1");
  });
  it("fails closed with no key file: no request is made", async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return new Response("{}");
    }) as unknown as typeof fetch;
    const r = await apiGet("/health", undefined, { cfg: cfgWithKey(null), fetchImpl });
    expect(r).toMatchObject({ ok: false, reason: "no_key" });
    expect(called).toBe(false);
  });
  it("turns each failure into a value and never throws", async () => {
    const cfg = cfgWithKey(KEY);
    const mk = (status: number) => (async () => new Response(JSON.stringify({ error: "X" }), { status })) as unknown as typeof fetch;
    expect(await apiGet("/h", undefined, { cfg, fetchImpl: mk(401) })).toMatchObject({ ok: false, reason: "auth" });
    expect(await apiGet("/h", undefined, { cfg, fetchImpl: mk(403) })).toMatchObject({ ok: false, reason: "scope" });
    expect(await apiGet("/h", undefined, { cfg, fetchImpl: mk(404) })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await apiGet("/h", undefined, { cfg, fetchImpl: mk(503) })).toMatchObject({ ok: false, reason: "unavailable" });
    const boom = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    expect(await apiGet("/h", undefined, { cfg, fetchImpl: boom })).toMatchObject({ ok: false, reason: "unavailable" });
    const html = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    expect(await apiGet("/h", undefined, { cfg, fetchImpl: html })).toMatchObject({ ok: false, reason: "invalid" });
  });
  it("refuses a malformed api url", async () => {
    const r = await apiGet("/h", undefined, { cfg: { ...cfgWithKey(KEY), apiUrl: "" } });
    expect(r).toMatchObject({ ok: false, reason: "no_url" });
  });
});

describe("a read whose asker has gone away", () => {
  it("is given up on at once, not when the api's own time is up", async () => {
    const taken: import("node:net").Socket[] = [];
    const server = createServer(() => undefined); // accepts, reads the request, answers nothing
    server.on("connection", (s) => taken.push(s));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const cfg = { ...cfgWithKey(KEY), apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
      const gone = new AbortController();
      setTimeout(() => gone.abort(), 100);
      const t0 = Date.now();
      const r = await apiGet("/orders", undefined, { cfg, signal: gone.signal });
      expect(r).toMatchObject({ ok: false, reason: "unavailable" });
      expect(Date.now() - t0).toBeLessThan(2000);
    } finally {
      for (const s of taken) s.destroy();
      await new Promise((r) => server.close(r));
    }
  });
});

describe("opening the api's stream", () => {
  it("gives up on an api that takes the connection and never answers, and says the stream cannot be made", async () => {
    const taken: import("node:net").Socket[] = [];
    const server = createServer(() => undefined); // accepts, reads the request, answers nothing
    server.on("connection", (s) => taken.push(s));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const cfg = { ...cfgWithKey(KEY), apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
      const t0 = Date.now();
      const res = await apiOpen("/sse", {}, new AbortController().signal, { cfg, firstByteMs: 300 });
      expect(res).toBeNull();
      expect(Date.now() - t0).toBeLessThan(3000);
      expect(taken.length).toBe(1);
    } finally {
      for (const s of taken) s.destroy();
      await new Promise((r) => server.close(r));
    }
  });

  it("leaves a stream that did answer open past that time", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(": hello\n\n");
      setTimeout(() => res.end("event: late\ndata: {}\n\n"), 600);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const cfg = { ...cfgWithKey(KEY), apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
      const res = await apiOpen("/sse", {}, new AbortController().signal, { cfg, firstByteMs: 300 });
      expect(res?.status).toBe(200);
      expect(await res!.text()).toContain("event: late");
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
