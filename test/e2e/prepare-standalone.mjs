// Puts next to the standalone server what the Dockerfile copies there. Done once per run: by the console's starter
// when one project runs, and by run-projects.mjs before it starts two consoles on the one build.
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";

export function prepareStandalone(root = process.cwd()) {
  const sa = join(root, ".next", "standalone");
  if (!existsSync(join(sa, "server.js"))) {
    console.error("no standalone build: run `pnpm build` first");
    process.exit(1);
  }
  cpSync(join(root, ".next", "static"), join(sa, ".next", "static"), { recursive: true });
  if (existsSync(join(root, "public"))) cpSync(join(root, "public"), join(sa, "public"), { recursive: true });
  cpSync(join(root, "contracts"), join(sa, "contracts"), { recursive: true });
  cpSync(join(root, "CORE_SHA"), join(sa, "CORE_SHA"));
  return sa;
}
