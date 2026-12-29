// Coupon rules in one place for the screens. The database applies the same rules again when a bill
// is saved (rnr_coupon_problem in supabase_migrations/2026-12-19_coupons_quotations.sql), so the
// usage limit and the other checks cannot be skipped from the browser.
// Today's date in India (same as lib/istDate todayIST; kept here so this file has no imports).
const todayIST = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export type CouponRow = {
  id?: number;
  code: string;
  percentage: number;
  is_active?: boolean;
  expiry_date?: string | null;
  usage_limit?: number | null;
  usage_count?: number | null;
  min_order_value?: number | null;
  sent_only?: boolean | null;
  sent_phones?: string[] | null;
};

/** A coupon applied to a bill or a quotation. */
export type AppliedCouponInfo = { code: string; percentage: number; minOrder: number; discount: number };

const inr = (n: number) => `₹${Number(n || 0).toFixed(2)}`;
const fmtDay = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

/** The coupon's discount on a product subtotal (delivery is never discounted). */
export const couponDiscountOn = (subtotal: number, percentage: number) =>
  Math.round(((Number(subtotal) || 0) * (Number(percentage) || 0)) / 100 * 100) / 100;

/** Problems that do not depend on this bill: turned off, expired, used up. */
export function couponBlocked(c: CouponRow, today = todayIST()): string | null {
  if (!c.is_active) return 'Turned off';
  // Valid for the whole expiry day, India time.
  if (c.expiry_date && today > String(c.expiry_date).slice(0, 10)) return `Expired on ${fmtDay(String(c.expiry_date))}`;
  const limit = Number(c.usage_limit || 0);
  const used = Number(c.usage_count || 0);
  if (limit > 0 && used >= limit) return `Used up (${used} of ${limit})`;
  return null;
}

/** null = the coupon can be used on this bill; otherwise the reason, in plain words. */
export function couponProblem(c: CouponRow | null | undefined, subtotal: number, phone?: string | null, today = todayIST()): string | null {
  if (!c) return 'This coupon code does not exist.';
  const blocked = couponBlocked(c, today);
  if (blocked === 'Turned off') return 'This coupon is turned off.';
  if (blocked?.startsWith('Expired')) return `This coupon expired on ${blocked.slice('Expired on '.length)}.`;
  if (blocked) return `This coupon is used up${blocked.slice('Used up'.length)}.`;
  if (c.sent_only) {
    const p = String(phone || '').replace(/\D/g, '').slice(-10);
    if (!p) return 'Enter the customer mobile number: this coupon works only for the numbers it was sent to.';
    if (!(c.sent_phones || []).includes(p)) return 'This coupon was not sent to this mobile number.';
  }
  const min = Number(c.min_order_value || 0);
  if (min > 0 && (Number(subtotal) || 0) < min) return `Minimum order is ${inr(min)} (this bill is ${inr(subtotal)}).`;
  return null;
}

/** Short line for the coupon list: "10% off · min ₹600 · 3 of 20 used · till 25 Dec 2026". */
export function couponSummary(c: CouponRow): string {
  const bits = [`${Number(c.percentage)}% off`];
  if (Number(c.min_order_value) > 0) bits.push(`min ₹${Number(c.min_order_value).toLocaleString('en-IN')}`);
  if (Number(c.usage_limit) > 0) bits.push(`${Number(c.usage_count || 0)} of ${c.usage_limit} used`);
  if (c.expiry_date) bits.push(`till ${fmtDay(String(c.expiry_date))}`);
  if (c.sent_only) bits.push('sent numbers only');
  return bits.join(' · ');
}
