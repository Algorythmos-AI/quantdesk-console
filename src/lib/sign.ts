import { createHmac } from "node:crypto";

// Core's publish signature (quantdesk_core.publish.sign): HMAC-SHA256 over `<unix seconds>.<bytes>`, sent as
// `sha256=<hex>` with the time and the key id. A GET has no body, so the api signs the request line instead.
export const TS_HEADER = "x-qd-timestamp";
export const SIG_HEADER = "x-qd-signature";
export const KEY_HEADER = "x-qd-key-id";
export const MACHINE_HEADERS = [KEY_HEADER, TS_HEADER, SIG_HEADER] as const;

export function sign(bytes: Uint8Array | string, key: string, ts: number): string {
  const h = createHmac("sha256", key);
  h.update(`${ts}.`);
  h.update(bytes);
  return `sha256=${h.digest("hex")}`;
}

/** What a GET's signature covers: `GET /path` or `GET /path?query`, exactly the bytes sent. */
export function requestLine(pathAndQuery: string): string {
  return `GET ${pathAndQuery}`;
}

export function signedGetHeaders(pathAndQuery: string, keyId: string, key: string, ts: number): Record<string, string> {
  return { [TS_HEADER]: String(ts), [KEY_HEADER]: keyId, [SIG_HEADER]: sign(requestLine(pathAndQuery), key, ts) };
}
