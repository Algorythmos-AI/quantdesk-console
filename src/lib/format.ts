// Ported from trading-lab-research@96b66c09 dashboard/src/lib/format.ts (DASH, num, signed, rMult, usd); changes: US dollars only, no paper wording.
export const DASH = "—";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function num(v: number | null | undefined, digits = 0): string {
  return isNum(v) ? v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : DASH;
}
export function signed(v: number | null | undefined, digits = 2): string {
  if (!isNum(v)) return DASH;
  const body = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return Number(body.replace(/,/g, "")) === 0 ? body : `${v > 0 ? "+" : "−"}${body}`;
}
export function rMult(v: number | null | undefined, digits = 2): string {
  const s = signed(v, digits);
  return s === DASH ? s : `${s}R`;
}
export function usd(v: number | null | undefined): string {
  if (!isNum(v)) return DASH;
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v < 0 ? "−" : ""}US$${s}`;
}
/** A gain or a loss in dollars, with its sign: "+US$1.20", "−US$0.50"; a figure that rounds to nothing has no sign. */
export function usdSigned(v: number | null | undefined): string {
  if (!isNum(v)) return DASH;
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return Number(s.replace(/,/g, "")) === 0 ? `US$${s}` : `${v > 0 ? "+" : "−"}US$${s}`;
}
export function price(v: number | null | undefined): string {
  return isNum(v) ? v.toFixed(2) : DASH;
}
/** A price a document gives: one under a cent says so, where two decimals would draw it as nothing at all. */
export const docPrice = (v: number): string => (v < 0.01 ? "under 0.01" : price(v));
export function words(code: string): string {
  return code.replaceAll("_", " ").toLowerCase();
}
