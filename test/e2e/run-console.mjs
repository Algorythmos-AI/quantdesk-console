// Starts the standalone server exactly as the image does, and writes everything it prints to E2E_SERVER_LOG, so the
// run can fail on any server error (global-teardown.ts) even when a pane's boundary hid it from the page.
import { spawn } from "node:child_process";
import { cpSync, createWriteStream, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const sa = join(root, ".next", "standalone");
if (!existsSync(join(sa, "server.js"))) {
  console.error("no standalone build: run `pnpm build` first");
  process.exit(1);
}
// What the Dockerfile copies next to server.js.
cpSync(join(root, ".next", "static"), join(sa, ".next", "static"), { recursive: true });
if (existsSync(join(root, "public"))) cpSync(join(root, "public"), join(sa, "public"), { recursive: true });
cpSync(join(root, "contracts"), join(sa, "contracts"), { recursive: true });
cpSync(join(root, "CORE_SHA"), join(sa, "CORE_SHA"));

const log = createWriteStream(process.env.E2E_SERVER_LOG ?? join(root, "test-results", "console.log"));
rmSync(process.env.E2E_SERVER_LOG ?? "", { force: true });
const child = spawn(process.execPath, ["server.js"], { cwd: sa, env: { ...process.env, HOSTNAME: "127.0.0.1", NODE_ENV: "production" }, stdio: ["ignore", "pipe", "pipe"] });
for (const s of [child.stdout, child.stderr]) {
  s.on("data", (b) => {
    log.write(b);
    process.stdout.write(b);
  });
}
const stop = () => child.kill("SIGTERM");
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
child.on("exit", (code) => process.exit(code ?? 0));
