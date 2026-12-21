import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// A client component's module graph is shipped to the browser. ajv compiles its checks with `new Function`, which the
// console's script policy refuses outside dev (src/lib/csp.ts: no 'unsafe-eval'), so a client module that reaches
// ajv or the contracts throws on load and the page never hydrates: no pane, no badge, no control (the D-032 env badge
// once imported its words from schemas.ts and did exactly this).

const ROOT = resolve(__dirname, "../..");
const SRC = join(ROOT, "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (base === null) return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

/** Value imports only: `import type` and `export type` are erased and ship nothing. */
function valueImports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const specs: string[] = [];
  const re = /^\s*(import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) if (m[2] !== undefined) specs.push(m[2]);
  return specs;
}

function reaches(start: string): string[] {
  const seen = new Set<string>();
  const bad: string[] = [];
  const walk = (file: string, path: string[]) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of valueImports(file)) {
      if (spec === "ajv" || spec.startsWith("ajv/") || spec.startsWith("@contracts/")) {
        bad.push([...path, spec].map((p) => p.replace(`${ROOT}/`, "")).join(" -> "));
        continue;
      }
      const next = resolveImport(file, spec);
      if (next !== null) walk(next, [...path, next]);
    }
  };
  walk(start, [start]);
  return bad;
}

const clientModules = files(SRC).filter((f) => /^\s*["']use client["']/m.test(readFileSync(f, "utf8")));

describe("the browser's modules", () => {
  it("are found", () => {
    expect(clientModules.length).toBeGreaterThan(5);
  });

  it("never reach ajv or a vendored contract, so the script policy lets them run", () => {
    expect(clientModules.flatMap(reaches)).toEqual([]);
  });
});
