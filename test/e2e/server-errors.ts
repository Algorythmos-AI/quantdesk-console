/**
 * The one server throw a browser test causes on purpose: `ages.spec.ts` feeds the Live page an arming record its
 * limits panel cannot draw, to show the panel fails alone. It is let through only as this exact message on this exact
 * route; the same message on any other route, and every other error, still fails the run.
 */
export const PROVOKED: readonly { route: string; error: string }[] = [{ route: "/live", error: "TypeError: Cannot read properties of null (reading 'engine')" }];

/** A line without the terminal colour codes Next wraps its mark in. */
const plain = (line: string): string => line.replace(/\u001b\[[0-9;]*m/g, "").trim();

type Provoked = readonly { route: string; error: string }[];

/** Our own error line (src/instrumentation.ts), when the line is one. */
function routed(line: string): { route: unknown; path: unknown; error: unknown } | null {
  const t = line.trim();
  if (!t.startsWith("{")) return null;
  try {
    const j = JSON.parse(t) as { level?: unknown; event?: unknown; route?: unknown; path?: unknown; error?: unknown };
    return j.level === "error" && j.event === "request_error" ? { route: j.route, path: j.path, error: j.error } : null;
  } catch {
    return null;
  }
}

/** The server output lines that count as a server error: our own JSON error lines (src/instrumentation.ts) and what Next prints for an unhandled failure. */
export function serverErrorLines(text: string, provoked: Provoked = PROVOKED): string[] {
  const lines = text.split("\n").filter((l) => /"level":"error"/.test(l) || /⨯|Unhandled|uncaught|ECONNREFUSED/i.test(l));
  const kept = lines.filter((l) => {
    const r = routed(l);
    return !(r && provoked.some((p) => r.route === p.route && r.path === p.route && r.error === p.error));
  });
  // What Next prints for the same throw carries no route. It is dropped only when no routed line left standing
  // carries that message: the same message from any other route keeps both lines.
  return kept.filter((l) => {
    const p = provoked.find((x) => plain(l) === `⨯ ${x.error}`);
    return !p || kept.some((k) => routed(k)?.error === p.error);
  });
}
