import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import ErrorPage from "@/app/error";
import { ControlBarHost } from "@/components/client/control-bar-host";

describe("a page that could not be drawn", () => {
  const html = renderToStaticMarkup(createElement(ErrorPage, { error: Object.assign(new Error("boom"), { digest: "d1" }), reset: () => undefined }));

  it("says so, as unknown and not as an all-clear, and does not vouch for the other pages", () => {
    expect(html).toContain("This page could not be drawn");
    expect(html).toContain("this is not an all-clear");
    expect(html).toContain("Reference d1.");
    expect(html).not.toMatch(/other pages are unaffected/i);
  });

  it("still carries the owner controls: every kill and the disarm, with nothing read", () => {
    for (const name of ["Owner controls", "Kill 1", "Kill 2", "Kill 3", "Disarm"]) expect(html).toContain(name);
  });
});

describe("the owner controls before any list has been read", () => {
  it("are drawn in full with no account, the desk's own engines and no delivery list", () => {
    const html = renderToStaticMarkup(createElement(ControlBarHost));
    for (const name of ["Kill 1", "Kill 2", "Kill 3", "Disarm"]) expect(html).toContain(name);
    expect(html).not.toContain('data-testid="deliveries"');
  });
});
