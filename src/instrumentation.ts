import type { Instrumentation } from "next";

// Every server error is one JSON line on stdout, always: the browser tests read the server's output and fail on any
// line with level "error" (a pane's error boundary can hide a throw from the page, never from this log).
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const line = {
    level: "error",
    event: "request_error",
    path: request.path,
    route: context.routePath,
    error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
  };
  process.stdout.write(`${JSON.stringify(line)}\n`);
};
