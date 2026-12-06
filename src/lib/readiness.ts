import committed from "@/data/readiness.json";
import { findDenied } from "./denylist";

/**
 * The live-readiness checklist and phase status (plan section 8 and revision 5). The api may serve it at `GET /readiness`;
 * until it does, the console draws the copy committed in `src/data/readiness.json`, which the owner updates by pull
 * request. Either way the document is checked here, and anything that does not fit is not drawn.
 */
export type PhaseStatus = "done" | "in_progress" | "not_started" | "next_phase";
/** "partial": evidence exists but the item is not met or not ticked; only the owner ticks an item. */
export type ItemStatus = "done" | "partial" | "open";

export interface Phase {
  id: string;
  name: string;
  status: PhaseStatus;
  owner: string;
  next: string;
  evidence: string | null;
  date: string | null;
}
export interface Item {
  id: string;
  item: string;
  status: ItemStatus;
  owner: string;
  next: string;
  evidence: string | null;
  date: string | null;
}
export interface ReadinessDoc {
  asOf: string;
  capitalUsd: number | null;
  firstEngine: string | null;
  phases: Phase[];
  checklist: Item[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
/** Short plain text: no markup, no line breaks, bounded. */
const text = (v: unknown, max = 300): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/[<>\n\r]/.test(v);
const textOrNull = (v: unknown): v is string | null => v === null || text(v);
const day = (v: unknown): v is string | null => v === null || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));
const PHASE_STATUS: readonly string[] = ["done", "in_progress", "not_started", "next_phase"];
const ITEM_STATUS: readonly string[] = ["done", "partial", "open"];

function common(v: Obj): boolean {
  return text(v.id, 40) && text(v.owner, 60) && text(v.next) && textOrNull(v.evidence) && day(v.date);
}

/** The document, or null when it does not fit (a single bad row fails the whole read: a checklist is not drawn in part). */
export function parseReadiness(b: unknown): ReadinessDoc | null {
  if (!isObj(b) || b.schema !== "quantdesk/readiness@1" || !day(b.as_of) || b.as_of === null) return null;
  if (!Array.isArray(b.phases) || !Array.isArray(b.checklist) || findDenied(b).length > 0) return null;
  const phases: Phase[] = [];
  for (const p of b.phases) {
    if (!isObj(p) || !common(p) || !text(p.name, 60) || !PHASE_STATUS.includes(p.status as string)) return null;
    phases.push({ id: p.id as string, name: p.name, status: p.status as PhaseStatus, owner: p.owner as string, next: p.next as string, evidence: p.evidence as string | null, date: p.date as string | null });
  }
  const checklist: Item[] = [];
  for (const c of b.checklist) {
    if (!isObj(c) || !common(c) || !text(c.item) || !ITEM_STATUS.includes(c.status as string)) return null;
    checklist.push({ id: c.id as string, item: c.item, status: c.status as ItemStatus, owner: c.owner as string, next: c.next as string, evidence: c.evidence as string | null, date: c.date as string | null });
  }
  return {
    asOf: b.as_of,
    capitalUsd: typeof b.capital_usd === "number" && Number.isFinite(b.capital_usd) ? b.capital_usd : null,
    firstEngine: text(b.first_engine, 24) ? b.first_engine : null,
    phases,
    checklist,
  };
}

/** The committed copy, checked like any other source. Null only if someone commits a file that does not fit. */
export const COMMITTED_READINESS: ReadinessDoc | null = parseReadiness(committed);

export interface ReadinessSummary {
  done: number;
  total: number;
  /** The first phase that is not done, if any. */
  current: Phase | null;
}

export function summarise(doc: ReadinessDoc): ReadinessSummary {
  return {
    done: doc.checklist.filter((c) => c.status === "done").length,
    total: doc.checklist.length,
    current: doc.phases.find((p) => p.status !== "done" && p.status !== "next_phase") ?? null,
  };
}
