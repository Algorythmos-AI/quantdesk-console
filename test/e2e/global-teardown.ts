import { existsSync, readFileSync } from "node:fs";
import { serverErrorLines } from "./server-errors";

// Fail the run on any server error, even when every page passed: a pane's error boundary can hide a throw from the
// page, never from the server's own log. An error is a JSON line with level "error" (src/instrumentation.ts) or any
// line Next prints for an unhandled failure. A failed read of the api is a `warn` and is not one: the console draws it
// as unknown, and the tests that cause one assert exactly that. The one throw a test causes on purpose is named in
// server-errors.ts (`PROVOKED`) and let through by its exact route and message.
export default function globalTeardown(): void {
  const file = process.env.E2E_SERVER_LOG;
  if (!file || !existsSync(file)) throw new Error("the console wrote no log: the run cannot show it threw nothing");
  const bad = serverErrorLines(readFileSync(file, "utf8"));
  if (bad.length > 0) {
    throw new Error([`The console threw ${bad.length} server error(s):`, ...bad.slice(0, 20).map((l) => `  ${l.slice(0, 300)}`)].join("\n"));
  }
}
