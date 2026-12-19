import { Gauge } from "lucide-react";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Badge } from "@/components/ui/badge";
import { CardTitle } from "@/components/ui/card";
import { Explain } from "@/components/ui/explain";
import { meterPercent, Stat } from "@/components/ui/stat";
import { NyTime } from "@/components/ny-time";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe("Badge", () => {
  it("is small by default and keeps its icon and word in either size", () => {
    const sm = html(h(Badge, { tone: "warn", children: "Entries held" }));
    expect(sm).toContain('data-size="sm"');
    expect(sm).toContain("Entries held");
    expect(sm).toContain("<svg");
    const md = html(h(Badge, { tone: "bad", size: "md", children: "Kill switch on" }));
    expect(md).toContain('data-size="md"');
    expect(md).toContain("text-sm");
    expect(md).toContain("<svg");
  });
});

describe("CardTitle", () => {
  it("is still a plain heading without an icon", () => {
    expect(html(h(CardTitle, null, "Limits"))).toBe('<h2 class="text-base font-semibold">Limits</h2>');
  });
  it("hides its icon from a screen reader and keeps the words", () => {
    const out = html(h(CardTitle, { icon: Gauge }, "Limits"));
    expect(out).toMatch(/^<h2 class="[^"]*flex[^"]*"><svg[^>]*aria-hidden="true"/);
    expect(out).toContain("Limits</h2>");
  });
});

describe("Stat", () => {
  it("says the figure and the limit in words, and the meter carries the same values", () => {
    const out = html(h(Stat, { label: "Loss today", value: "$120", meter: { value: 120, max: 500, text: "$120 of the $500 limit", tone: "warn" } }));
    expect(out).toContain("Loss today");
    expect(out).toContain("$120");
    expect(out).toContain("$120 of the $500 limit");
    expect(out).toContain('role="meter"');
    expect(out).toContain('aria-valuenow="120"');
    expect(out).toContain('aria-valuemax="500"');
    expect(out).toContain('aria-valuetext="$120 of the $500 limit"');
    expect(out).toContain("width:24%");
    expect(out).toContain("bg-warn");
  });

  it("draws no bar when the figure could not be read: an empty bar would read as nothing used", () => {
    const out = html(h(Stat, { label: "Loss today", value: "Not known", meter: { value: null, max: 500, text: "Not known: the limit is $500" } }));
    expect(out).not.toContain('role="meter"');
    expect(out).not.toContain("width:");
    expect(out).toContain('data-meter="unknown"');
    expect(out).toContain("Not known: the limit is $500");
  });

  it("keeps the meter's value inside its range when the figure is past the limit, and says the figure in words", () => {
    const out = html(h(Stat, { label: "Loss today", value: "$620", meter: { value: 620, max: 500, text: "$620: $120 past the $500 limit", tone: "bad" } }));
    expect(out).toContain('aria-valuenow="500"');
    expect(out).toContain('aria-valuetext="$620: $120 past the $500 limit"');
    expect(out).toContain("width:100%");
    expect(html(h(Stat, { label: "R", value: "−1R", meter: { value: -1, min: 0, max: 3, text: "−1R" } }))).toContain('aria-valuenow="0"');
  });

  it("draws no bar for a limit that is not a limit", () => {
    const out = html(h(Stat, { label: "Open risk", value: "$0", meter: { value: 0, max: 0, text: "No limit set" } }));
    expect(out).not.toContain('role="meter"');
    expect(out).toContain("No limit set");
  });

  it("fills the track to its ends and never past them", () => {
    expect(meterPercent(250, 0, 500)).toBe(50);
    expect(meterPercent(900, 0, 500)).toBe(100);
    expect(meterPercent(-5, 0, 500)).toBe(0);
    expect(meterPercent(Number.NaN, 0, 500)).toBe(0);
    expect(meterPercent(1, 5, 5)).toBe(0);
  });
});

describe("Explain", () => {
  it("is a native disclosure, closed unless asked, with its words in the page", () => {
    const out = html(h(Explain, { summary: "Why held", children: "No heartbeat since the open." }));
    expect(out).toMatch(/^<details data-slot="explain"/);
    expect(out).not.toContain(" open=");
    expect(out).toContain("<summary");
    expect(out).toContain("Why held");
    expect(out).toContain("No heartbeat since the open.");
    expect(html(h(Explain, { open: true, children: "x" }))).toContain('open=""');
  });
});

describe("NyTime", () => {
  it("draws a readable instant in New York time, with the ISO only in dateTime and title", () => {
    const out = html(h(NyTime, { iso: "2026-12-19T15:30:00Z" }));
    expect(out).toContain("10:30 New York");
    expect(out).toContain('dateTime="2026-12-19T15:30:00Z"');
  });
  it.each([
    ["Z, no fraction (the mock's iso())", "2026-12-19T15:30:00Z"],
    ["Z, milliseconds (JavaScript toISOString)", "2026-12-19T15:30:00.123Z"],
    ["Z, microseconds (the api's page-lost ...ffffffZ)", "2026-12-19T15:30:00.123456Z"],
    ["Z, nanoseconds (the contracts allow 1 to 9 digits)", "2026-12-19T15:30:00.123456789Z"],
    ["+00:00, microseconds (Python isoformat, the api's iso_utc)", "2026-12-19T15:30:00.123456+00:00"],
    ["+00:00, no fraction (Python isoformat)", "2026-12-19T15:30:00+00:00"],
    ["-05:00 offset", "2026-12-19T10:30:00-05:00"],
    ["seconds left out", "2026-12-19T15:30Z"],
  ])("reads every form our producers send: %s", (_what, iso) => {
    const out = html(h(NyTime, { iso }));
    expect(out).toContain("10:30 New York");
    expect(out).not.toContain("unknown time");
  });
  it("draws a session day as that day", () => {
    const out = html(h(NyTime, { iso: "2026-12-18" }));
    expect(out).toContain("Dec 18");
    expect(out).not.toContain("unknown time");
  });
  it("never prints a string it cannot read: an icon and the words unknown time, no raw string anywhere", () => {
    const out = html(h(NyTime, { iso: "garbage-<b>2026" }));
    expect(out).toContain("unknown time");
    expect(out).toContain("<svg");
    expect(out).not.toContain("garbage");
    expect(out).not.toContain("<time");
  });
});
