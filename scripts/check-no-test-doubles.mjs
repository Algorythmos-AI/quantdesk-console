// Fail when shipped code holds a test double (brief rule 1). Same rule as the python repos' check: no folder named
// `test` or `tests`, and no file or folder whose name contains fake, stub, shadow or sim. It looks at the app's own
// code (src/), at the built app inside the standalone output (never its node_modules), and, with a folder argument, at
// any other root (the CI runs it inside the image).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const FORBIDDEN = /fake|stub|shadow|sim/i;
const TEST_DIRS = new Set(["test", "tests", "__tests__", "e2e", "mock-api", "fixtures"]);
const SKIP = new Set(["node_modules"]);

function walk(root, dir, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    const isDir = statSync(p).isDirectory();
    const rel = relative(root, p);
    const stem = isDir ? name : name.replace(/\.[^.]+$/, "");
    if (isDir && TEST_DIRS.has(name)) out.push(`${rel}: a test folder`);
    else if (FORBIDDEN.test(stem)) out.push(`${rel}: a test-double name`);
    if (isDir) walk(root, p, out);
  }
}

const roots = process.argv.slice(2);
if (roots.length === 0) {
  roots.push("src");
  if (existsSync(".next/standalone")) roots.push(".next/standalone");
}
const problems = [];
for (const r of roots) {
  if (!existsSync(r)) problems.push(`${r}: not a folder`);
  else walk(r, r, problems);
}
for (const p of problems) console.error(`test double in shipped code: ${p}`);
if (problems.length === 0) console.log("no test doubles in shipped code");
process.exit(problems.length ? 1 : 0);
