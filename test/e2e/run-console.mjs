// Starts the standalone server exactly as the image does, and writes everything it prints to E2E_SERVER_LOG, so the
// run can fail on any server error (global-teardown.ts) even when a pane's boundary hid it from the page.
import { spawn } from "node:child_process";
import { createWriteStream, rmSync } from "node:fs";
import { join } from "node:path";
import { prepareStandalone } from "./prepare-standalone.mjs";

const root = process.cwd();
// Two consoles on one build (run-projects.mjs) are handed a build that is already prepared: neither copies into it
// while the other is serving from it.
const sa = process.env.E2E_STANDALONE_READY === "1" ? join(root, ".next", "standalone") : prepareStandalone(root);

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
