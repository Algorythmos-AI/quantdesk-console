/** The server output lines that count as a server error: our own JSON error lines (src/instrumentation.ts) and what Next prints for an unhandled failure. */
export function serverErrorLines(text: string): string[] {
  return text.split("\n").filter((l) => /"level":"error"/.test(l) || /⨯|Unhandled|uncaught|ECONNREFUSED/i.test(l));
}
