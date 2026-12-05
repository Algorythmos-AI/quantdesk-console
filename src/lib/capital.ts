import { EXEC_LIMITS } from "./exec-limits";

/**
 * What the starting capital means for one entry. These are constants in the console, not values read from the gateway:
 * when the owner changes the capital or execution's equity fraction, this file changes in the same pull request.
 *
 * Source: quantdesk-infra `docs/handover/options-clone-review.md`, finding C8 (owner decision pending), and
 * quantdesk-execution `risk/limits.py` (`equity_fraction` 0.25). With equity US$500 the gateway's binding cap is 25% of
 * equity, so one entry commits at most US$125: one contract with an ask of at most US$1.25 (1.25 accepted, 1.26 refused
 * with SIZE_ZERO). Plan revision 5 sets US$500 and one contract on day one.
 */
export const STARTING_CAPITAL_USD = 500;
export const EQUITY_FRACTION = EXEC_LIMITS.equityFraction;
export const CONTRACT_MULTIPLIER = 100;
export const DAY_ONE_CONTRACTS = 1;

/** The most one entry may commit: equity × the fraction. */
export const MAX_ENTRY_USD = STARTING_CAPITAL_USD * EQUITY_FRACTION;
/** The dearest ask the gateway will size to one contract. */
export const MAX_ASK_USD = MAX_ENTRY_USD / CONTRACT_MULTIPLIER;
