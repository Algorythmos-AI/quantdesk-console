/**
 * `auto` of the api's `GET /control/state`, key for key as the api answers it when no standing yes was ever given and
 * nothing was reported. `over` changes the object, `sw` its `switch`. The mock api and every test build theirs here, so
 * none of them holds a shape of its own (test/unit/standing-switch.test.ts compares it with the api's own answer).
 */
export function autoAnswer(over: Record<string, unknown> = {}, sw: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    granted: false,
    granted_at: null,
    grant_figures_sha256: null,
    grant_figures: null,
    figures_match: null,
    figures_checked_at: null,
    night: { ny_date: "2026-12-01", attempted: false, refused: false, armed: false, taken: false, judged: false },
    outcome: "pending",
    switch: { state: "off", reason_code: null, since: null, reported_at: null, ended_by: null, ...sw },
    ...over,
  };
}

/** `kill` of the same answer when every kill file could be read and none is set, key for key as the api gives it. */
export const KILLS_READ = { root: { state: null, unreadable: false }, engines: { gap_hunter: { state: null, unreadable: false, source: "none" }, options_clone: { state: null, unreadable: false, source: "none" } } } as const;
