/**
 * lib/gst.ts
 *
 * Item-level GST and Retail / Wholesale pricing. One calculation used by the billing panel,
 * quotations, receipts, invoices and analytics. The database runs the same rules in
 * rnr_bill_calc() (supabase_migrations/2026-12-20_retail_wholesale_gst_invoices.sql) and
 * refuses a bill whose totals do not match, so the browser can never save a wrong total.
 *
 * Rules (all money in whole paise so there is no floating drift):
 *  1. Line amount  = price × quantity.            Subtotal = sum of line amounts.
 *  2. Bill discounts (manual + coupon) come off BEFORE GST. They are shared out over the lines
 *     in proportion to each line amount (running-total rounding, so the shares add up exactly).
 *  3. Exclusive line: taxable = net amount,              GST = taxable × rate / 100.
 *     Inclusive line: taxable = net amount / (1 + rate/100), GST = net amount − taxable.
 *     (GST is never added on top of a GST-inclusive price.)
 *  4. Line total = taxable + GST.  Delivery is added after GST and is never taxed.
 *  5. Grand total = sum of line totals + delivery.
 *  6. Each rate's GST is split CGST / SGST 50:50 to the paisa.
 */

export type TaxMode = "inclusive" | "exclusive";
export type SaleType = "RETAIL" | "WHOLESALE";

/** Rates offered in the dropdowns. On a bill line any other rate (0 – 100) can be typed too. */
export const GST_PRESETS = [0, 3, 5, 12, 18, 28, 40] as const;
export const MAX_GST_RATE = 100;

export const SALE_TYPES: { value: SaleType; label: string }[] = [
  { value: "RETAIL", label: "Retail" },
  { value: "WHOLESALE", label: "Wholesale" },
];

export const saleTypeLabel = (t: string | null | undefined) =>
  String(t || "").toUpperCase() === "WHOLESALE" ? "Wholesale" : "Retail";

export const normalizeSaleType = (t: unknown): SaleType =>
  String(t || "").toUpperCase() === "WHOLESALE" ? "WHOLESALE" : "RETAIL";

export const normalizeTaxMode = (m: unknown, fallback: TaxMode = "inclusive"): TaxMode => {
  const v = String(m || "").toLowerCase();
  return v === "exclusive" ? "exclusive" : v === "inclusive" ? "inclusive" : fallback;
};

/** A typed GST rate: a number from 0 to 100 with at most 2 decimals, else null. */
export function parseGstRate(raw: unknown): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > MAX_GST_RATE) return null;
  return Math.round(n * 100) / 100;
}

export const fmtRate = (r: number) => `${Number.isInteger(r) ? r : Number(r.toFixed(2))}%`;

/** GSTIN: 2-digit state code, 10-character PAN, entity number, Z, check character (15 characters). */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export function gstinProblem(raw: string | null | undefined): string | null {
  const v = String(raw || "").trim().toUpperCase();
  if (!v) return null; // optional
  if (v.length !== 15) return "GSTIN must have 15 characters.";
  if (!GSTIN_PATTERN.test(v)) return "GSTIN format looks wrong (for example 33ABCDE1234F1Z5).";
  return null;
}

export interface TaxLineInput {
  price: number;
  qty: number;
  gst_rate?: number | null;
  tax_mode?: string | null;
}

export interface TaxLineResult {
  gross: number;
  discount: number;
  net: number;
  taxable: number;
  gst: number;
  total: number;
  rate: number;
  mode: TaxMode;
}

export interface RateBreakdown {
  rate: number;
  taxable: number;
  gst: number;
  cgst: number;
  sgst: number;
  inclusive: number; // GST inside inclusive prices at this rate
  exclusive: number; // GST added on top at this rate
}

export interface LineTaxBill {
  lines: TaxLineResult[];
  subtotal: number;
  discount: number;
  net: number;
  taxable: number;
  gst: number;
  cgst: number;
  sgst: number;
  delivery: number;
  grandTotal: number;
  breakdown: RateBreakdown[];
  /** The one rate on the bill, or null when it has several. */
  singleRate: number | null;
  /** "inclusive" / "exclusive" when every taxed line uses it, "mixed" otherwise, null with no GST. */
  mode: TaxMode | "mixed" | null;
}

const paise = (rupees: number) => Math.round((Number(rupees) || 0) * 100);
const rupees = (p: number) => p / 100;
const bp = (rate: number) => Math.round((Number(rate) || 0) * 100); // rate in hundredths of a percent
/** round(a / b) for a >= 0, b > 0, exact on whole numbers of any size (half rounds up, like the database). */
const roundDiv = (a: bigint, b: bigint): number => Number((BigInt(2) * a + b) / (BigInt(2) * b));
/** price × quantity in paise, exact: price to the paisa, quantity to 3 decimals (same as the database). */
const linePaise = (price: number, qty: number): number => {
  const pp = BigInt(Math.round((Number(price) || 0) * 100));
  const qm = BigInt(Math.round((Number(qty) || 0) * 1000));
  if (pp <= BigInt(0) || qm <= BigInt(0)) return 0;
  return roundDiv(pp * qm, BigInt(1000));
};

export function calcLineTaxBill(input: {
  items: TaxLineInput[];
  manualDiscount?: number;
  couponDiscount?: number;
  delivery?: number;
}): LineTaxBill {
  const items = input.items || [];
  const gross = items.map((it) => linePaise(it.price, it.qty));
  const subtotalP = gross.reduce((a, b) => a + b, 0);
  const discountP = Math.min(subtotalP, Math.max(0, paise(input.manualDiscount || 0) + paise(input.couponDiscount || 0)));
  const deliveryP = Math.max(0, paise(input.delivery || 0));

  let cumGross = 0;
  let cumShare = 0;
  const byRate = new Map<number, RateBreakdown>();
  const modes = new Set<TaxMode>();
  const lines: TaxLineResult[] = items.map((it, i) => {
    cumGross += gross[i];
    const cum = subtotalP > 0 ? roundDiv(BigInt(discountP) * BigInt(cumGross), BigInt(subtotalP)) : 0;
    const d = cum - cumShare;
    cumShare = cum;
    const net = gross[i] - d;
    const rateBp = Math.max(0, bp(it.gst_rate ?? 0));
    const mode = normalizeTaxMode(it.tax_mode);
    let taxable = net;
    let gst = 0;
    if (rateBp > 0 && net > 0) {
      if (mode === "inclusive") {
        taxable = roundDiv(BigInt(net) * BigInt(10000), BigInt(10000 + rateBp));
        gst = net - taxable;
      } else {
        gst = roundDiv(BigInt(net) * BigInt(rateBp), BigInt(10000));
      }
    }
    const rate = rateBp / 100;
    if (rateBp > 0) {
      modes.add(mode);
      const row = byRate.get(rateBp) || { rate, taxable: 0, gst: 0, cgst: 0, sgst: 0, inclusive: 0, exclusive: 0 };
      row.taxable += taxable;
      row.gst += gst;
      if (mode === "inclusive") row.inclusive += gst;
      else row.exclusive += gst;
      byRate.set(rateBp, row);
    }
    return { gross: rupees(gross[i]), discount: rupees(d), net: rupees(net), taxable: rupees(taxable), gst: rupees(gst), total: rupees(taxable + gst), rate, mode };
  });

  const breakdown = [...byRate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, r]) => {
      const cg = Math.floor(r.gst / 2);
      return { rate: r.rate, taxable: rupees(r.taxable), gst: rupees(r.gst), cgst: rupees(cg), sgst: rupees(r.gst - cg), inclusive: rupees(r.inclusive), exclusive: rupees(r.exclusive) };
    });
  const taxableP = lines.reduce((s, l) => s + paise(l.taxable), 0);
  const gstP = lines.reduce((s, l) => s + paise(l.gst), 0);
  const cgstP = breakdown.reduce((s, r) => s + paise(r.cgst), 0);
  return {
    lines,
    subtotal: rupees(subtotalP),
    discount: rupees(discountP),
    net: rupees(subtotalP - discountP),
    taxable: rupees(taxableP),
    gst: rupees(gstP),
    cgst: rupees(cgstP),
    sgst: rupees(gstP - cgstP),
    delivery: rupees(deliveryP),
    grandTotal: rupees(taxableP + gstP + deliveryP),
    breakdown,
    singleRate: breakdown.length === 1 ? breakdown[0].rate : breakdown.length === 0 ? 0 : null,
    mode: modes.size === 0 ? null : modes.size === 1 ? [...modes][0] : "mixed",
  };
}

/** True when a bill / quotation line list carries its own GST (bills from 2026-12-20 on). */
type LooseLine = Record<string, unknown> | null | undefined;

export function hasLineTax(items: LooseLine[] | null | undefined): boolean {
  return Array.isArray(items) && items.some((it) => !!it && it.gst_rate !== undefined && it.gst_rate !== null && it.gst_rate !== "");
}

/** The GST settings a product brings to a bill line: its own, or the shop default when it has none. */
export function productTax(
  product: { gstRate?: number | null; gstMode?: string | null } | null | undefined,
  shopDefault: { gstOn: boolean; rate: number; mode: TaxMode },
): { gst_rate: number; tax_mode: TaxMode; fromDefault: boolean } {
  const r = product?.gstRate;
  if (r !== null && r !== undefined && Number.isFinite(Number(r))) {
    return { gst_rate: Number(r), tax_mode: normalizeTaxMode(product?.gstMode, shopDefault.mode), fromDefault: false };
  }
  return { gst_rate: shopDefault.gstOn ? Number(shopDefault.rate) || 0 : 0, tax_mode: shopDefault.mode, fromDefault: true };
}

/** The GST fields of a stored bill / quotation line, copied only when present (old lines have none). */
export function lineTaxFields(it: LooseLine | unknown): { gst_rate?: number; tax_mode?: TaxMode; hsn_code?: string | null; price_type?: SaleType } {
  const out: { gst_rate?: number; tax_mode?: TaxMode; hsn_code?: string | null; price_type?: SaleType } = {};
  if (!it || typeof it !== "object") return out;
  const o = it as Record<string, unknown>;
  if (o.gst_rate !== undefined && o.gst_rate !== null && o.gst_rate !== "" && Number.isFinite(Number(o.gst_rate))) {
    out.gst_rate = Number(o.gst_rate);
    out.tax_mode = normalizeTaxMode(o.tax_mode);
  }
  if (o.hsn_code) out.hsn_code = String(o.hsn_code);
  if (o.price_type) out.price_type = normalizeSaleType(o.price_type);
  return out;
}
