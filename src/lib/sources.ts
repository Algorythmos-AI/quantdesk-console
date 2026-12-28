/**
 * Where each thing the console draws comes from, and which phase of the plan delivers it. Every empty state names its
 * source here, so "not reported" always says who has not sent what, and when that is expected.
 *
 * The phases are the plan's (revision 5, `quantdesk-infra/docs/handover/plan-rev5-clone-first.md`): P2 market data on the
 * host, P7 Gap Hunter's own phase. What execution sends is described by what must be running for it to arrive, not by a
 * phase: it arrives on whichever account the owner has set, so the words name no account and no go-live. The owner
 * updates these words by pull request when a phase moves.
 */
export interface Source {
  /** What is missing, as a noun phrase. */
  what: string;
  /** Who sends it to the api. */
  sender: string;
  /** When it is expected to start arriving. */
  phase: string;
}

export const SOURCES = {
  snapshot_options_clone: {
    what: "the Options Clone's desk snapshot",
    sender: "execution, every few seconds while it runs",
    phase: "when execution is running and has sent its first snapshot",
  },
  snapshot_gap_hunter: {
    what: "Gap Hunter's desk snapshot",
    sender: "execution",
    phase: "P7, Gap Hunter's own phase after the clone has a live record",
  },
  orders: {
    what: "order events",
    sender: "execution's journal",
    phase: "when the engine sends its first intent",
  },
  focus: {
    what: "the options edition (focus names and levels)",
    sender: "the owner's cloud routines, through the api's ingest route (live since 21 Dec 2026)",
    phase: "when the routines run each session day, before the clone freezes its focus at 09:25 New York",
  },
  radar: {
    what: "the pre-market radar",
    sender: "the owner's cloud routines, through the api's ingest route",
    phase: "when the routine runs on each session day, before the options clone first looks for it at 06:45 New York",
  },
  tca: {
    what: "execution-quality (TCA) reports",
    sender: "quantdesk-research, which today runs with no network and writes files only: no sender or ingest job exists yet",
    phase: "when a sender is built (quantdesk-research or quantdesk-infra); running execution alone does not bring it",
  },
  drift: {
    what: "drift reports",
    sender: "quantdesk-research, which today runs with no network and writes files only: no sender or ingest job exists yet",
    phase: "when a sender is built (quantdesk-research or quantdesk-infra); running execution alone does not bring it",
  },
  attribution: {
    what: "P&L attribution reports",
    sender: "quantdesk-research, which today runs with no network and writes files only: no sender or ingest job exists yet",
    phase: "when a sender is built (quantdesk-research or quantdesk-infra); running execution alone does not bring it",
  },
  replay: {
    what: "replay-parity reports",
    sender: "quantdesk-research, which today runs with no network and writes files only: no sender or ingest job exists yet",
    phase: "when a sender is built (quantdesk-research or quantdesk-infra); running execution alone does not bring it",
  },
  gates: {
    what: "evidence-gate reports",
    sender: "quantdesk-research, which today runs with no network and writes files only: no sender or ingest job exists yet",
    phase: "when a sender is built (quantdesk-research or quantdesk-infra); running execution alone does not bring it",
  },
  trades: {
    what: "booked trades",
    sender: "execution's fills",
    phase: "when the first trade has closed",
  },
  audit: {
    what: "control audit entries",
    sender: "the api, on every owner arm, disarm or kill",
    phase: "the first owner control action",
  },
  execution: {
    what: "execution's heartbeat",
    sender: "execution",
    phase: "when execution is deployed and running",
  },
  "market-data": {
    what: "market-data's heartbeat",
    sender: "market-data",
    phase: "P2 market data (deployed at the end of P1)",
  },
  reconcile: {
    what: "execution's running check against the broker",
    sender: "execution's heartbeat",
    phase: "when execution is running: its heartbeat carries this check",
  },
} as const satisfies Record<string, Source>;

export type SourceKey = keyof typeof SOURCES;

/** "Sent by X; expected from Y." (or "expected when Y"). */
export function sourceWords(s: Source): string {
  return `Sent by ${s.sender}; expected ${s.phase.startsWith("when ") ? s.phase : `from ${s.phase}`}.`;
}

/** The source behind an engine's snapshot. */
export function snapshotSource(engine: string): Source {
  return engine === "gap_hunter" ? SOURCES.snapshot_gap_hunter : engine === "options_clone" ? SOURCES.snapshot_options_clone : { what: `the ${engine} snapshot`, sender: "execution", phase: "that engine's own phase" };
}

/** The source behind a service's heartbeat. */
export function serviceSource(service: string): Source | null {
  return service === "execution" ? SOURCES.execution : service === "market-data" ? SOURCES["market-data"] : null;
}

/**
 * The api's own "nothing sent yet" answer: a 404 with a code the api uses for an empty store. A bare 404 (no code, or
 * another one) stays a failed read: it may be a wrong route or a proxy, and is never taken as "never arrived".
 */
export const NONE_YET_CODES: readonly string[] = ["NO_SNAPSHOT", "NO_EDITION"];
export function isNoneYet(r: { ok: boolean; reason?: string; code?: string | null }): boolean {
  return !r.ok && r.reason === "not_found" && typeof r.code === "string" && NONE_YET_CODES.includes(r.code);
}
