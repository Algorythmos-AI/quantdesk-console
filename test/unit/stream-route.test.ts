import { describe, expect, it, vi } from "vitest";
import { OUTAGE_FRAME } from "@/lib/stream-relay";

const opened = vi.hoisted(() => ({ answer: null as Response | null }));
vi.mock("@/lib/api", () => ({ apiOpen: async () => opened.answer }));

import { GET } from "@/app/api/stream/route";

const own = () => new Request("https://desk.example/api/stream", { headers: { "sec-fetch-site": "same-origin" } });
const enc = new TextEncoder();
const body = (text: string) => new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(enc.encode(text)), c.close()) });

describe("the stream route when the live updates cannot be served", () => {
  it("says so in one frame, the same whether the api could not be opened, answered with an error, or opened and said it itself", async () => {
    const outages: (Response | null)[] = [
      null,
      new Response("no", { status: 503 }),
      new Response(body("retry: 10000\nevent: unavailable\ndata: {}\n\n"), { status: 200 }),
      new Response(body('retry: 1\nevent: unavailable\ndata: {"why":"never"}\n\n'), { status: 200 }),
    ];
    for (const answer of outages) {
      opened.answer = answer;
      const res = await GET(own());
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/event-stream");
      expect(await res.text()).toBe(OUTAGE_FRAME);
    }
  });
});
