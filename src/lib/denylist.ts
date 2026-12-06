// Ported from trading-lab-research@96b66c09 dashboard/src/lib/validate.ts (DENY_PATHS, DENY_KEYS, findDenied); changes: also looks inside a JSON-string field (`raw`), as quantdesk-api does; applied to what the api sends us.
// Defence in depth: keys that must never be drawn, even if a response carried them (RESTRICTED data class).

export const DENY_PATHS: ReadonlySet<string> = new Set([
  "research.decisions[].title",
  "research.hypotheses[].name",
  "research.hypotheses[].statement",
  "spec.title",
  "spec.open",
]);
export const DENY_KEYS: ReadonlySet<string> = new Set(["headlines", "review_url", "subject", "statement", "setup", "catalyst_headline", "catalyst_category"]);
const MAX_HITS = 10;
const JSON_STRING_FIELDS: ReadonlySet<string> = new Set(["raw"]);

/** JSON-pointer paths of every denylisted key in `data` (at most ten). Paths only, never values. */
export function findDenied(data: unknown): string[] {
  const hits: string[] = [];
  const walk = (node: unknown, pattern: string, pointer: string) => {
    if (hits.length >= MAX_HITS) return;
    if (Array.isArray(node)) {
      node.forEach((c, i) => walk(c, `${pattern}[]`, `${pointer}/${i}`));
      return;
    }
    if (node === null || typeof node !== "object") return;
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      const cp = pattern ? `${pattern}.${key}` : key;
      const ptr = `${pointer}/${key.slice(0, 60)}`;
      if (DENY_KEYS.has(key) || DENY_PATHS.has(cp)) hits.push(ptr);
      if (JSON_STRING_FIELDS.has(key) && typeof child === "string") {
        try {
          const inner: unknown = JSON.parse(child);
          if (inner !== null && typeof inner === "object") walk(inner, "", `${ptr}~`);
        } catch {
          // not JSON: nothing inside to read
        }
      }
      walk(child, cp, ptr);
    }
  };
  walk(data, "", "");
  return hits.slice(0, MAX_HITS);
}
