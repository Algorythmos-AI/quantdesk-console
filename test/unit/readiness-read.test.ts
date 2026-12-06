import { beforeEach, describe, expect, it, vi } from "vitest";
import committed from "@/data/readiness.json";
import type { ApiResult } from "@/lib/api";

// `GET /readiness` through the one api door, driven by hand: the committed copy may stand in only when the api itself
// says it holds no checklist (404 with the code NO_READINESS). A bare 404, or one with another code, is a failed read
// with no document (R-console-6).
const apiGet = vi.fn<(path: string, query?: unknown) => Promise<ApiResult<unknown>>>();
vi.mock("@/lib/api", () => ({ apiGet: (path: string, query?: unknown) => apiGet(path, query) }));
const { readReadinessDoc, NO_READINESS_CODE } = await import("@/lib/reads");

const notFound = (code: string | null): ApiResult<never> => ({ ok: false, reason: "not_found", status: 404, code });

describe("readReadinessDoc", () => {
  beforeEach(() => apiGet.mockReset());

  it("draws the api's checklist when it serves one that fits", async () => {
    apiGet.mockResolvedValue({ ok: true, data: { ...committed, as_of: "2026-12-06" }, status: 200 });
    const r = await readReadinessDoc();
    expect(r.source).toBe("api");
    expect(r.doc?.asOf).toBe("2026-12-06");
    expect(r.apiReason).toBeNull();
    expect(apiGet.mock.calls[0]![0]).toBe("/readiness");
  });
  it("falls back to the committed copy only on the api's own 404 NO_READINESS", async () => {
    apiGet.mockResolvedValue(notFound(NO_READINESS_CODE));
    const r = await readReadinessDoc();
    expect(r.source).toBe("committed");
    expect(r.doc?.asOf).toBe(committed.as_of);
    expect(r.apiReason).toBeNull();
  });
  it("treats any other 404 as a failed read with no document, never as the committed copy", async () => {
    for (const code of ["NOT_FOUND", "NO_SNAPSHOT", "", null]) {
      apiGet.mockResolvedValue(notFound(code));
      const r = await readReadinessDoc();
      expect(r.doc).toBeNull();
      expect(r.source).toBe("api");
      expect(r.apiReason).toBe("not_found");
    }
  });
  it("keeps the committed copy, naming the failure, when the api fails in another way", async () => {
    for (const f of [
      { ok: false, reason: "unavailable", status: 503, code: "INTERNAL" },
      { ok: false, reason: "auth", status: 401, code: "UNAUTHORIZED" },
      { ok: false, reason: "unavailable", status: null, code: null },
    ] as ApiResult<never>[]) {
      apiGet.mockResolvedValue(f);
      const r = await readReadinessDoc();
      expect(r.source).toBe("committed");
      expect(r.doc).not.toBeNull();
      expect(r.apiReason).toBe((f as { reason: string }).reason);
    }
  });
  it("does not draw an api checklist that fails its shape or the denylist; the committed copy stands in and says why", async () => {
    apiGet.mockResolvedValue({ ok: true, data: { ...committed, statement: "x" }, status: 200 });
    const r = await readReadinessDoc();
    expect(r.source).toBe("committed");
    expect(r.apiReason).toBe("invalid");
  });
});
