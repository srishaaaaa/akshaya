// Quotations: a price proposal for a customer. NOT a sale: saving, editing, printing or sharing one
// never touches stock, bills, credits or analytics. Only "Convert to Invoice" makes a real bill
// (through the normal billing path) and that is where stock comes off, once.
// Tables / functions: supabase_migrations/2026-12-18_quotations.sql.
import { realCustomerName, saleCustomerName } from './customerName';
import { formatPrintQty, lineRateSuffix, packWord, PACK_TYPES } from './inventory';
import { calculateBillTotals } from './orderTotals';
import { addDaysIsoDate, todayIST } from './istDate';
import { normalizeSaleType, normalizeTaxMode, type SaleType, type TaxMode } from './gst';

export type QuotationStatus = 'OPEN' | 'CONVERTED' | 'CANCELLED';

export type QuotationLine = {
  id?: string;
  product_id?: string | null;
  stock_item_id?: string | null;
  price_tier_id?: string | null;
  tier_qty_base?: number | null;
  sell_type?: 'LOOSE' | 'PACKAGED' | null;
  name: string;
  description?: string | null;
  quantity: number;
  unit?: string | null;
  rate: number;
  line_total?: number;
  image_url?: string | null;
  /** This line's GST (carried from Billing). */
  gst_rate?: number | null;
  tax_mode?: TaxMode | null;
  hsn_code?: string | null;
  price_type?: SaleType | null;
  taxable_amount?: number | null;
  gst_amount?: number | null;
};

export type Quotation = {
  id: string;
  quotation_no: string;
  customer_name: string;
  phone: string;
  address?: string | null;
  customer_gstin?: string | null;
  quotation_date: string; // YYYY-MM-DD
  valid_until: string; // YYYY-MM-DD
  status: QuotationStatus;
  is_gst: boolean;
  gst_percentage: number;
  tax_mode: 'exclusive' | 'inclusive';
  discount_type: 'FIXED' | 'PERCENT';
  discount_value: number;
  subtotal: number;
  discount_amount: number;
  taxable_amount: number;
  gst_amount: number;
  grand_total: number;
  /** Coupon on the quotation (never counted as used until the quotation becomes an invoice). */
  coupon_code?: string | null;
  coupon_percentage?: number;
  coupon_discount?: number;
  /** RETAIL / WHOLESALE price list the quotation was made with. */
  sale_type: SaleType;
  delivery_charge: number;
  notes?: string | null;
  converted_order_id?: string | null;
  converted_invoice_no?: string | null;
  converted_at?: string | null;
  created_at?: string;
  updated_at?: string;
  /** Login role that made the quotation (list only; never part of the shared customer page). */
  created_by?: string | null;
  items: QuotationLine[];
};

/** What the editor sends to be saved (totals are always worked out again by the database). */
export type QuotationInput = {
  id?: string | null;
  customer_name: string;
  phone: string;
  address?: string | null;
  customer_gstin?: string | null;
  quotation_date: string;
  valid_until: string;
  is_gst: boolean;
  gst_percentage: number;
  tax_mode: 'exclusive' | 'inclusive';
  discount_type: 'FIXED' | 'PERCENT';
  discount_value: number;
  coupon_code?: string | null;
  coupon_percentage?: number;
  sale_type?: SaleType;
  delivery_charge?: number;
  notes?: string | null;
  items: QuotationLine[];
};

export const QUOTATION_VALID_DAYS = 30;

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const day = (v: unknown) => String(v || '').slice(0, 10);

/** A database row (+ its lines) as the app uses it. */
export function quotationFromRow(row: any, lines: any[] = []): Quotation {
  return {
    id: String(row.id),
    quotation_no: String(row.quotation_no || ''),
    customer_name: realCustomerName(row.customer_name),
    phone: String(row.phone || ''),
    address: row.address || null,
    customer_gstin: row.customer_gstin || null,
    quotation_date: day(row.quotation_date),
    valid_until: day(row.valid_until),
    status: (['OPEN', 'CONVERTED', 'CANCELLED'].includes(row.status) ? row.status : 'OPEN') as QuotationStatus,
    is_gst: Boolean(row.is_gst),
    gst_percentage: num(row.gst_percentage),
    tax_mode: row.tax_mode === 'inclusive' ? 'inclusive' : 'exclusive',
    discount_type: row.discount_type === 'PERCENT' ? 'PERCENT' : 'FIXED',
    discount_value: num(row.discount_value),
    subtotal: num(row.subtotal),
    discount_amount: num(row.discount_amount),
    taxable_amount: num(row.taxable_amount),
    gst_amount: num(row.gst_amount),
    grand_total: num(row.grand_total),
    coupon_code: row.coupon_code || null,
    coupon_percentage: num(row.coupon_percentage),
    coupon_discount: num(row.coupon_discount),
    sale_type: normalizeSaleType(row.sale_type),
    delivery_charge: num(row.delivery_charge),
    notes: row.notes || null,
    converted_order_id: row.converted_order_id || null,
    converted_invoice_no: row.converted_invoice_no || null,
    converted_at: row.converted_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    items: [...lines]
      .sort((a, b) => num(a.line_no) - num(b.line_no))
      .map((l) => ({
        id: l.id ? String(l.id) : undefined,
        product_id: l.product_id || null,
        stock_item_id: l.stock_item_id || null,
        price_tier_id: l.price_tier_id || null,
        tier_qty_base: l.tier_qty_base != null ? num(l.tier_qty_base) : null,
        sell_type: l.sell_type === 'LOOSE' || l.sell_type === 'PACKAGED' ? l.sell_type : null,
        name: String(l.name || 'Item'),
        description: l.description || null,
        quantity: num(l.quantity),
        unit: l.unit || null,
        rate: num(l.rate),
        line_total: num(l.line_total),
        image_url: l.image_url || null,
        // Quotations saved before item GST carry the old whole-quotation GST on every line.
        gst_rate: l.gst_rate !== null && l.gst_rate !== undefined && l.gst_rate !== '' ? num(l.gst_rate) : row.is_gst ? num(row.gst_percentage) : 0,
        tax_mode: normalizeTaxMode(l.tax_mode || row.tax_mode, 'exclusive'),
        hsn_code: l.hsn_code || null,
        price_type: l.price_type ? normalizeSaleType(l.price_type) : normalizeSaleType(row.sale_type),
        taxable_amount: l.taxable_amount != null ? num(l.taxable_amount) : null,
        gst_amount: l.gst_amount != null ? num(l.gst_amount) : null,
      })),
  };
}

/** Totals for the preview, with the same item-GST rules the billing panel and the database use. */
export function quotationTotals(q: Pick<QuotationInput, 'items' | 'discount_type' | 'discount_value' | 'coupon_code' | 'coupon_percentage' | 'delivery_charge'>) {
  const sub = Math.round(q.items.reduce((n, l) => n + num(l.rate) * num(l.quantity), 0) * 100) / 100;
  const coupon = q.coupon_code ? Math.round(sub * num(q.coupon_percentage)) / 100 : 0;
  return calculateBillTotals({
    items: q.items.map((l) => ({ price: num(l.rate), qty: num(l.quantity), gst_rate: num(l.gst_rate), tax_mode: normalizeTaxMode(l.tax_mode, 'exclusive') })),
    discountType: q.discount_type,
    discountValue: num(q.discount_value),
    couponDiscount: coupon,
    deliveryFee: num(q.delivery_charge),
  });
}

/** Status the list shows: an open quotation past its Valid Until date reads "Expired". */
export function quotationDisplayStatus(q: Pick<Quotation, 'status' | 'valid_until'>, today = new Date()): 'Open' | 'Expired' | 'Converted' | 'Cancelled' {
  if (q.status === 'CONVERTED') return 'Converted';
  if (q.status === 'CANCELLED') return 'Cancelled';
  return q.valid_until && q.valid_until < todayIST(today) ? 'Expired' : 'Open';
}

/** Today in India (the shop's date), "YYYY-MM-DD". */
export const isoToday = () => todayIST();

export const addDaysIso = (iso: string, days: number) => addDaysIsoDate(iso, days);

export const fmtQuoteDate = (iso: string) =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

/** Friendly text for errors the database raises (INVALID_QUOTATION: ..., QUOTATION_LOCKED: ...). */
export function friendlyQuotationError(err: unknown): string {
  const msg = String((err as { message?: string })?.message || err || '');
  if (/coupon_code|coupon_percentage|coupon_discount|coupon_redemptions|rnr_coupon/i.test(msg) && /not find|does not exist|schema cache/i.test(msg)) {
    return 'Coupons on quotations need a database update: run supabase_migrations/2026-12-19_coupons_quotations.sql in Supabase, then try again.';
  }
  if (/quotation_items|quotations|rnr_save_quotation|rnr_convert_quotation|schema cache/i.test(msg) && /not find|does not exist|schema cache/i.test(msg)) {
    return 'Quotations need a database update: run supabase_migrations/2026-12-18_quotations.sql in Supabase, then try again.';
  }
  const m = /(INVALID_QUOTATION|QUOTATION_LOCKED|INSUFFICIENT_STOCK|INVALID_SALE|INVALID_TOTALS|COUPON_INVALID):\s*([\s\S]*)$/.exec(msg);
  if (m) return m[1] === 'INSUFFICIENT_STOCK' ? `Not enough stock: ${m[2]}` : m[1] === 'COUPON_INVALID' ? `Coupon not applied: ${m[2]}` : m[2];
  return msg || 'The quotation could not be saved. Please try again.';
}

/** WhatsApp text for a quotation: the number, validity, total and the link to the quotation page. */
export function buildQuotationMessage(q: Pick<Quotation, 'customer_name' | 'quotation_no' | 'valid_until' | 'grand_total' | 'items'>, shopName: string, link: string): string {
  const name = realCustomerName(q.customer_name);
  const hello = name ? `Hello ${name}!` : 'Hello!';
  const total = (Number(q.grand_total) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return [
    hello,
    '',
    `Thank you for your enquiry with *${shopName}*.`,
    `Here is your quotation *${q.quotation_no}*.`,
    '',
    `Items: ${q.items.length}`,
    `*Total: ₹${total}*`,
    `Valid until: ${fmtQuoteDate(q.valid_until)}`,
    '',
    '📄 View / download your quotation:',
    link,
    '',
    'This is a quotation, not a bill. Reply here to confirm your order.',
  ].join('\n');
}

/**
 * A quotation in the shape the invoice printout reads, so it prints with the same design
 * (thermal or A4) titled QUOTATION. Nothing here is a bill: no payment lines, no invoice number.
 */
export function quotationAsPrintOrder(q: Quotation) {
  const t = quotationTotals(q);
  return {
    id: q.quotation_no,
    invoice_no: q.quotation_no,
    customer_name: q.customer_name,
    customer_phone: q.phone,
    phone: q.phone,
    customer_address: q.address || null,
    customer_gstin: q.customer_gstin || null,
    sale_type: q.sale_type,
    created_at: `${day(q.quotation_date)}T12:00:00+05:30`,
    status: 'QUOTATION',
    payment_mode: '',
    items: q.items.map((l) => ({
      snapshot_name: l.name,
      description: l.description || null,
      snapshot_price: num(l.rate),
      quantity: num(l.quantity),
      unit: l.unit || null,
      sell_type: l.sell_type || null,
      tier_qty_base: l.tier_qty_base ?? null,
      image_url: l.image_url || null,
      gst_rate: num(l.gst_rate),
      tax_mode: normalizeTaxMode(l.tax_mode, 'exclusive'),
      hsn_code: l.hsn_code || null,
      price_type: l.price_type || q.sale_type,
    })),
    discount_type: q.discount_type,
    discount_value: num(q.discount_value),
    manualDiscount: t.manualDiscount,
    couponDiscount: t.couponDiscount,
    coupon_code: q.coupon_code || null,
    delivery_charge: num(q.delivery_charge),
    grand_total: t.grandTotal,
    amount_paid: t.grandTotal,
  };
}

/** What makes the shared A4 / thermal design a quotation: its title, Valid until, notes and no payment lines. */
export function quotationPrintDoc(q: Quotation) {
  return {
    title: 'QUOTATION',
    meta: [{ label: 'Valid until', value: fmtQuoteDate(q.valid_until) }],
    hidePayment: true,
    notes: q.notes || null,
  };
}

type QtyLine = { qty: number; unit?: string | null; sellType?: string | null; tierQtyBase?: number | null };

/**
 * Quantity of a quotation line, the same on screen and on paper: one number with its unit. "50 kg", "300 g",
 * "1.5 kg" (3 of a 500 g size), "50 Packets". An item typed by hand has no unit and shows its count.
 */
export function quoteQty({ qty, unit, sellType, tierQtyBase }: QtyLine): string {
  const text = formatPrintQty(qty, unit, sellType, tierQtyBase);
  const word = String(unit || '').trim().toLowerCase();
  if (String(sellType || '').toUpperCase() !== 'PACKAGED' || !['pack', ...PACK_TYPES].includes(word)) return text;
  const plural = Number(qty) === 1 ? '' : /(s|x|ch|sh)$/.test(word) ? 'es' : 's';
  return `${text} ${packWord(word)}${plural}`;
}

/** What a loose rate is for ("300 g", "kg"). Empty when that is the very quantity already shown, and for packs. */
export function quoteRateFor({ qty, unit, sellType, tierQtyBase }: QtyLine): string {
  if (tierQtyBase && Number(qty) === 1) return '';
  if (tierQtyBase) return formatPrintQty(1, unit, sellType, tierQtyBase);
  return lineRateSuffix(unit, sellType).replace(/^\//, '');
}

export const QUOTATION_CSV_HEADER = [
  'QT No', 'Customer', 'Mobile', 'GSTIN', 'Quotation Date', 'Valid Until', 'Retail/Wholesale', 'Coupon',
  'Subtotal (₹)', 'Discount (₹)', 'Coupon Discount (₹)', 'GST (₹)', 'Delivery (₹)', 'Grand Total (₹)', 'Status', 'Converted Invoice',
];

/** One CSV row per quotation (the list as filtered on screen). Amounts are worked out the same way as on screen. */
export function quotationCsvRows(list: Quotation[], today = new Date()): (string | number)[][] {
  const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
  return list.map((q) => {
    const t = quotationTotals(q);
    return [
      q.quotation_no,
      saleCustomerName(q.customer_name),
      q.phone || '',
      q.customer_gstin || '',
      day(q.quotation_date),
      day(q.valid_until),
      normalizeSaleType(q.sale_type) === 'WHOLESALE' ? 'Wholesale' : 'Retail',
      q.coupon_code || '',
      r2(t.subtotal),
      r2(t.manualDiscount),
      r2(t.couponDiscount),
      r2(t.gstAmount),
      r2(t.deliveryFee),
      r2(Number(q.grand_total) || t.grandTotal),
      quotationDisplayStatus(q, today),
      q.converted_invoice_no || '',
    ];
  });
}
