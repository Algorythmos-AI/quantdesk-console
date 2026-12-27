// Runs the browser tests of the phone and of the desktop, and the visual run (playwright.visual.config.ts: every page
// compared with its picture, at a frozen instant), all three at the same time: `pnpm test:e2e`.
//
// Inside one run the tests still go one after another, because a mock api holds one scenario at a time
// (playwright.config.ts). So each of the two runs here gets its own mock api and its own console, on its own ports,
// with its own key file, server log, results folder and report. They share only the build, which is prepared once,
// before either starts. The run fails if either fails, and each still fails on any server error of its own console.
//
// Other arguments are passed to every run, e.g. `pnpm test:e2e -g "kill"`. One project alone: `pnpm test:e2e:one --project=phone`.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { prepareStandalone } from "./prepare-standalone.mjs";

// `--only=<project>` runs one of the three (CI gives each its own machine, .github/workflows/ci.yml). A name that is none
// of them stops the run, and so does a run alone that finds no test: it never passes with nothing run.
const only = process.argv.find((a) => a.startsWith("--only="))?.slice("--only=".length);

const ALL = [
  { project: "phone", port: 3100, api: 8100 },
  { project: "desktop", port: 3101, api: 8101 },
  // Both viewports in one run: it has its own frozen mock api and console. Arguments meant for the other two (a spec
  // file, a -g) may match none of its tests, which is not a failure.
  { project: "visual", port: 3102, api: 8102, args: ["-c", "playwright.visual.config.ts", ...(only === undefined ? ["--pass-with-no-tests"] : [])] },
];

const RUNS = only === undefined ? ALL : ALL.filter((r) => r.project === only);
if (RUNS.length === 0) {
  console.error(`--only=${only}: no such run (${ALL.map((r) => r.project).join(", ")})`);
  process.exit(1);
}

prepareStandalone();
const extra = process.argv.slice(2).filter((a) => !a.startsWith("--only="));
const started = Date.now();

const one = ({ project, port, api, args }) =>
  new Promise((resolve) => {
    const env = { ...process.env, E2E_PORT: String(port), MOCK_API_PORT: String(api), E2E_STANDALONE_READY: "1", PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/${project}` };
    // Each run makes its own folder for its key and its server log (playwright.config.ts).
    delete env.E2E_DIR;
    delete env.E2E_SERVER_LOG;
    const child = spawn("pnpm", ["exec", "playwright", "test", ...(args ?? [`--project=${project}`]), `--output=test-results/${project}`, ...extra], { env, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) {
      // A workflow command (`::error file=…`) must start its line to be read as one; every other line says whose it is.
      createInterface({ input: stream }).on("line", (line) => console.log(line.startsWith("::") ? line : `[${project}] ${line}`));
    }
    child.on("error", (e) => {
      console.log(`[${project}] could not be started: ${e.message}`);
      resolve({ project, code: 1 });
    });
    child.on("exit", (code, signal) => resolve({ project, code: code ?? (signal ? 1 : 0) }));
  });

const results = await Promise.all(RUNS.map(one));
for (const r of results) console.log(`[${r.project}] ${r.code === 0 ? "passed" : `FAILED (exit ${r.code})`}`);
console.log(`all runs took ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(results.every((r) => r.code === 0) ? 0 : 1);
