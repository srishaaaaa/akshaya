import { realCustomerName, saleCustomerName } from './customerName';
import { hasLineTax, lineTaxFields, normalizeSaleType, normalizeTaxMode, type SaleType } from './gst';
import { friendlyQuotationError } from './quotations';
import { metaToOrderFields, buildSplitDetails, estimateGstPercent, readOrderMeta } from './orderMeta';
import { sql } from './db';
import { BROCHURE_CATALOGUE_ITEMS, OFFICIAL_COURSE_CATEGORIES, catalogItemToProduct } from './courses';
import { isSupabaseConfigured, supabase } from './supabase';
import { PRODUCT_IMAGE_BUCKET } from './productImages';
import { calculateOrderTotals } from './orderTotals';
import { completeOrder, type SettlementPayment } from './completeOrder';
import {
  Product,
  Category,
  Customer,
  OrderRow,
  OrderItemRow,
  OrderWithRelations,
  CartItem,
  Expense,
  PaymentMode,
  AdvanceOrderRow,
  AdvanceOrderItemRow,
  AdvanceOrderStatus,
  AdvanceOrderWithRelations,
  ProductVariant,
  StockItemInput,
  StockAdjustType,
  PriceTier,
} from './types';
import { displayStock, fromBase, itemLabel, normalizeUnit, sellTypeProblem, type SellType, type Unit } from './inventory';
import { todayIST } from './istDate';

// ── Product row helpers ─────────────────────────────────────────────────────
// Columns added by supabase_product_details_migration.sql. Until that script is
// run, writes retry without them so saving a product never fails.
const PRODUCT_EXTRA_COLUMNS = [
  'name_ta',
  'variants',
  'show_in_billing',
  'barcode',
] as const;

const isMissingColumnError = (error: any): boolean => {
  const msg = String(error?.message || '');
  return error?.code === 'PGRST204' || error?.code === '42703' || /column/i.test(msg);
};

const parseVariants = (raw: unknown): ProductVariant[] => {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((v: any) => v && String(v.name || '').trim())
    .map((v: any, i: number) => ({
      id: String(v.id || `v${i + 1}`),
      name: String(v.name).trim(),
      price: v.price === null || v.price === undefined || v.price === '' ? null : Number(v.price),
      cost: v.cost === null || v.cost === undefined || v.cost === '' ? null : Number(v.cost),
      stock: Math.max(0, Math.floor(Number(v.stock) || 0)),
      barcode: v.barcode ? String(v.barcode).trim() || null : null,
      lowStockAlert: Number(v.lowStockAlert) > 0 ? Math.floor(Number(v.lowStockAlert)) : null,
    }));
};

/** One product_stock_items row -> the selling option the screens use (display units). */
export const stockItemToVariant = (row: any): ProductVariant => {
  const sellType: SellType = String(row.sell_type).toUpperCase() === 'LOOSE' ? 'LOOSE' : 'PACKAGED';
  const unit: Unit = normalizeUnit(row.unit) || (sellType === 'LOOSE' ? 'kg' : 'piece');
  const stockBase = Number(row.stock_qty) || 0;
  const lowStockBase = Number(row.low_stock_qty) || 0;
  const packSize = row.pack_size === null || row.pack_size === undefined ? null : Number(row.pack_size);
  const packType = row.pack_type || null;
  const view = { sellType, unit, packSize, packType, stockBase, label: row.label || null };
  return {
    id: String(row.id),
    name: itemLabel(view),
    label: row.label || null,
    price: Number(row.selling_price) || 0,
    cost: Number(row.cost_price) || 0,
    stock: displayStock(view),
    barcode: sellType === 'LOOSE' ? null : row.barcode || null,
    lowStockAlert: sellType === 'LOOSE' ? fromBase(lowStockBase, unit) : Math.round(lowStockBase),
    sellType,
    unit,
    packSize,
    packType,
    stockBase,
    lowStockBase,
    showInBilling: row.show_in_billing !== false,
    pricingMode: sellType === 'LOOSE' && String(row.pricing_mode).toUpperCase() === 'FIXED' ? 'FIXED' : 'PER_UNIT',
    priceTiers: Array.isArray(row.product_price_tiers)
      ? row.product_price_tiers
          .filter((t: any) => t && t.is_active !== false)
          .filter((t: any) => String(t.price_type || 'RETAIL').toUpperCase() !== 'WHOLESALE')
          .map((t: any) => ({ id: String(t.id), qtyBase: Number(t.qty_base) || 0, price: Number(t.price) || 0, imageUrl: t.image_url || null }))
          .sort((a: PriceTier, b: PriceTier) => a.qtyBase - b.qtyBase)
      : [],
    wholesalePrice: row.wholesale_price === null || row.wholesale_price === undefined ? null : Number(row.wholesale_price) || null,
    wholesaleTiers: Array.isArray(row.product_price_tiers)
      ? row.product_price_tiers
          .filter((t: any) => t && t.is_active !== false && String(t.price_type || '').toUpperCase() === 'WHOLESALE')
          .map((t: any) => ({ id: String(t.id), qtyBase: Number(t.qty_base) || 0, price: Number(t.price) || 0, imageUrl: t.image_url || null }))
          .sort((a: PriceTier, b: PriceTier) => a.qtyBase - b.qtyBase)
      : [],
    imageUrl: row.image_url || null,
  };
};

const activeStockItems = (p: any): ProductVariant[] | null => {
  if (!Array.isArray(p?.product_stock_items)) return null;
  return p.product_stock_items
    .filter((r: any) => r && r.is_active !== false)
    .sort((a: any, b: any) =>
      (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) ||
      (a.sell_type === b.sell_type ? 0 : a.sell_type === 'LOOSE' ? -1 : 1) ||
      String(a.created_at || '').localeCompare(String(b.created_at || '')),
    )
    .map(stockItemToVariant);
};

const productExtras = (p: any) => {
  const options = activeStockItems(p);
  const base = {
    barcode: p.barcode || null,
    name_ta: p.name_ta || null,
    variants: options ?? parseVariants(p.variants),
    show_in_billing: p.show_in_billing !== false,
  };
  if (!options) return base;
  // With selling options the product-level numbers are derived from them: a product is
  // "out of stock" only when every option is empty (no adding kg to packets).
  const inStock = options.filter((o) => (o.stockBase ?? 0) > 0).length;
  const prices = options.map((o) => Number(o.price) || 0).filter((n) => n > 0);
  const costs = options.map((o) => Number(o.cost) || 0).filter((n) => n > 0);
  return {
    ...base,
    barcode: null,
    stock_quantity: inStock,
    low_stock_alert: 0,
    selling_price: prices.length ? Math.min(...prices) : Number(p.price || p.offer_price || 0),
    purchase_price: costs.length ? Math.min(...costs) : Number(p.purchase_price || 0),
  };
};

/**
 * Bills made before the login role was saved with the bill: the role recorded on their stock movement
 * when they were sold. Advances are left out, because their stock moves when somebody receives the
 * balance, which is not always who booked them.
 */
async function creatorsFromStockLog(orders: any[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const missing = orders
    .filter((o) => {
      const d = o.split_details && typeof o.split_details === 'object' ? o.split_details : {};
      const fromAdvance = o.is_advance || o.order_type === 'ADVANCE' || o.reference_number || d.advance_booked_at || Number(d.advance_paid) > 0;
      return o.invoice_no && !d.created_by && !fromAdvance;
    })
    .map((o) => String(o.invoice_no));
  const read = async (nos: string[]): Promise<void> => {
    const { data, error } = await supabase
      .from('inventory_logs')
      .select('reference_id, actor')
      .eq('movement_type', 'SALE')
      .not('actor', 'is', null)
      .in('reference_id', nos);
    if (error) return; // older database without the movement columns: the role stays unknown
    // The server returns at most 1,000 rows: a full page may have left bills out, so ask in halves.
    if ((data || []).length >= 1000 && nos.length > 1) {
      const half = Math.ceil(nos.length / 2);
      await Promise.all([read(nos.slice(0, half)), read(nos.slice(half))]);
      return;
    }
    for (const r of data || []) found.set(String(r.reference_id), String(r.actor));
  };
  const chunks: string[][] = [];
  for (let i = 0; i < missing.length; i += 150) chunks.push(missing.slice(i, i + 150));
  await Promise.all(chunks.map(read));
  return found;
}

/** True when the database has not had the loose / packaged migration yet. */
const isMissingInventorySchema = (error: any): boolean => {
  const msg = String(error?.message || '');
  return (
    error?.code === 'PGRST200' || error?.code === 'PGRST202' || error?.code === '42P01' || error?.code === '42883' ||
    /product_stock_items|rnr_record_sale|rnr_save_stock_items|rnr_adjust_stock|rnr_pack_stock|rnr_assign_barcode|schema cache/i.test(msg)
  );
};

export const INVENTORY_MIGRATION_HINT =
  'The database needs the loose / packaged inventory update. Run supabase_migrations/2026-12-11_loose_packaged_inventory.sql in the Supabase SQL Editor, then try again.';

/** Turns a database error into a message a cashier / admin can act on. */
export const friendlyStockError = (error: any): string => {
  if (isMissingInventorySchema(error)) return INVENTORY_MIGRATION_HINT;
  const msg = String(error?.message || error || 'Something went wrong');
  if (/uq_psi_loose_variant_name/.test(msg)) return 'Two variants of this product have the same name. Give each variant a different name.';
  if (/uq_psi_one_loose/.test(msg)) return 'The database still allows only one loose option per product. Run supabase_migrations/2026-12-30_loose_variants.sql, then try again.';
  const m = /^(INSUFFICIENT_STOCK|INVALID_SALE|INVALID_TOTALS|INVALID_PAYMENT|INVALID_OPTIONS|INVALID_ADJUSTMENT|INVALID_PACKING|INVALID_BARCODE|PRODUCT_NOT_FOUND):\s*([\s\S]*)$/.exec(msg);
  if (!m) return msg;
  return m[1] === 'INSUFFICIENT_STOCK' ? `Not enough stock: ${m[2]}` : m[2];
};

const PRODUCT_SELECT_WITH_TIERS = '*, product_stock_items(*, product_price_tiers(*))';
const PRODUCT_SELECT_WITH_OPTIONS = '*, product_stock_items(*)';

/** Shown when HSN / GST / wholesale / invoice numbering is used before the 2026-12-20 SQL was run. */
export const RETAIL_WHOLESALE_MIGRATION_HINT =
  'The database needs the 2026-12-20 update (HSN, item GST, retail/wholesale prices, INV numbering). Run supabase_migrations/2026-12-20_retail_wholesale_gst_invoices.sql in the Supabase SQL Editor, then try again.';

/** True when the fixed-price / loose tracking update has not been run yet. */
const isMissingPricingSchema = (error: any): boolean => {
  const msg = String(error?.message || '');
  return (
    error?.code === 'PGRST200' || error?.code === '42P01' || error?.code === '42883' ||
    /product_price_tiers|loose_sale_tracking|rnr_void_sale|pricing_mode|price_tier_id|tier_qty_base/i.test(msg)
  );
};

export const PRICING_MIGRATION_HINT =
  'The database needs the fixed-price update. Run supabase_migrations/2026-12-13_fixed_loose_pricing_tracking.sql in the Supabase SQL Editor, then try again.';

export const VARIANT_IMAGES_MIGRATION_HINT =
  'The database needs the variant photo update. Run supabase_migrations/2026-12-16_variant_images.sql in the Supabase SQL Editor, then save again.';

/** A sale that must stop (not enough stock, invalid line...). Never retried through the old fallback. */
export class SaleError extends Error {}

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Random invoice number, the way bills were numbered before the INV-<year>-00001 sequence. */
const legacyInvoiceNo = () => `INV-${new Date().getFullYear()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

// Whether the database has the invoice-number sequence (2026-12-20 update). Checked once a minute at most.
let invoiceSeqCache: { ok: boolean; at: number } | null = null;
async function supportsInvoiceSequence(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  if (invoiceSeqCache && Date.now() - invoiceSeqCache.at < 60_000) return invoiceSeqCache.ok;
  const { error } = await supabase.rpc('rnr_peek_invoice_no');
  const ok = !error;
  invoiceSeqCache = { ok, at: Date.now() };
  if (!ok) console.warn('Invoice sequence not available yet (run the 2026-12-20 SQL update):', error?.message);
  return ok;
}

/** Number of an advance order saved before 2026-12-23, when advances had their own DEP reference. */
const isDepositNo = (id: string) => /^DEP-/i.test(id);
const legacyDepositNo = () => `DEP-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;

/** True when a database function does not exist yet (its SQL update has not been run). */
const isMissingFunction = (error: any): boolean =>
  error?.code === 'PGRST202' || error?.code === '42883' || /could not find the function/i.test(String(error?.message || ''));

export const ONE_NUMBER_MIGRATION_HINT =
  'The database needs the 2026-12-23 update. Run supabase_migrations/2026-12-23_one_invoice_number.sql in the Supabase SQL Editor, then try again.';

/** The next invoice number the database will give (a preview: nothing is taken). null on older databases. */
export async function peekNextInvoiceNo(): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const { data, error } = await supabase.rpc('rnr_peek_invoice_no');
  return error || typeof data !== 'string' ? null : data;
}

/**
 * Bills saved before the loose / packaged update (or advance orders made then) only carry a
 * product id. Find the selling option they meant: the only option of that product, or the one
 * whose label is in the line name ("Product (M)" / "Product – 100 g Packet").
 */
async function resolveLegacyStockLines(items: CartItem[]): Promise<CartItem[]> {
  const missing = items.filter((i) => i.product_id && !i.stock_item_id);
  if (missing.length === 0 || !isSupabaseConfigured) return items;
  const ids = Array.from(new Set(missing.map((i) => String(i.product_id))));
  const { data, error } = await supabase
    .from('product_stock_items')
    .select('*, products(name)')
    .in('product_id', ids)
    .eq('is_active', true);
  if (error || !data) return items;
  return items.map((i) => {
    if (!i.product_id || i.stock_item_id) return i;
    const opts = data.filter((r: any) => String(r.product_id) === String(i.product_id));
    const name = (i.name || '').trim().toLowerCase();
    const match =
      opts.length === 1
        ? opts[0]
        : opts.find((r: any) => {
            const label = itemLabel({
              sellType: r.sell_type,
              unit: normalizeUnit(r.unit) || 'piece',
              packSize: r.pack_size === null ? null : Number(r.pack_size),
              packType: r.pack_type,
              label: r.label,
            }).toLowerCase();
            return name.endsWith(`(${label})`) || name.endsWith(`– ${label}`) || name.endsWith(`- ${label}`);
          });
    if (!match) return i;
    const sellType: SellType = match.sell_type === 'LOOSE' ? 'LOOSE' : 'PACKAGED';
    return {
      ...i,
      stock_item_id: String(match.id),
      sell_type: sellType,
      unit: sellType === 'LOOSE' ? normalizeUnit(i.unit) || normalizeUnit(match.unit) || 'kg' : i.unit || match.pack_type || 'pack',
    };
  });
}

/**
 * Append one row to the stock ledger (inventory_logs). The reason is stored as
 * "TYPE: [Variant] note" so the Stock Movements screen can label it; variant
 * rows carry that variant's own before/after counts. Logging never blocks the
 * stock change itself, and a no-change is not logged.
 */
async function logStockMovement(input: {
  productId: string;
  type: 'OPENING' | 'RESTOCK' | 'RETURN' | 'DAMAGE' | 'CORRECTION' | 'EDIT' | 'SALE';
  before: number;
  after: number;
  variantName?: string | null;
  note?: string | null;
  reference?: string | null;
}): Promise<void> {
  const before = Number(input.before) || 0;
  const after = Number(input.after) || 0;
  if (before === after || !isSupabaseConfigured) return;
  const tag = input.variantName ? `[${input.variantName}] ` : '';
  try {
    await supabase.from('inventory_logs').insert({
      product_id: input.productId,
      old_quantity: before,
      new_quantity: after,
      adjustment: after - before,
      reason: `${input.type}: ${tag}${(input.note || '').trim()}`.trim(),
      reference_id: input.reference || null,
    });
  } catch (err) {
    console.warn('Failed to record stock movement:', err);
  }
}

/** Log every variant/stock difference between two versions of a product. */
async function logStockDiff(
  productId: string,
  before: { stock: number; variants: ProductVariant[] },
  after: { stock: number; variants: ProductVariant[] },
  type: 'OPENING' | 'EDIT',
): Promise<void> {
  const note = type === 'OPENING' ? 'Opening stock' : 'Changed in product form';
  if (before.variants.length === 0 && after.variants.length === 0) {
    await logStockMovement({ productId, type, before: before.stock, after: after.stock, note });
    return;
  }
  // Moving from a single count to variants (or back): close the old count first.
  if (before.variants.length === 0 && before.stock > 0) {
    await logStockMovement({ productId, type: 'EDIT', before: before.stock, after: 0, note: 'Split into variants' });
  }
  for (const old of before.variants) {
    if (!after.variants.some((v) => v.id === old.id)) {
      await logStockMovement({ productId, type: 'EDIT', variantName: old.name, before: old.stock, after: 0, note: 'Variant removed' });
    }
  }
  for (const v of after.variants) {
    const old = before.variants.find((o) => o.id === v.id);
    await logStockMovement({
      productId,
      type: old ? type : 'OPENING',
      variantName: v.name,
      before: old ? old.stock : 0,
      after: v.stock,
      note: old ? note : 'Opening stock',
    });
  }
  if (after.variants.length === 0 && after.stock > 0) {
    await logStockMovement({ productId, type, before: 0, after: after.stock, note: 'Variants turned off' });
  }
}

const withoutExtraColumns = (row: Record<string, any>) => {
  const copy = { ...row };
  for (const c of PRODUCT_EXTRA_COLUMNS) delete copy[c];
  return copy;
};

// Utility to generate unique ID
const uid = () => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const isUuid = (val: unknown): boolean =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());

const keyFilter = (id: string, col: string = 'invoice_no'): string => {
  if (!id || typeof id !== 'string' || !id.trim()) {
    return `${col}.eq.__invalid_id__`;
  }
  const cleanId = id.trim();
  return isUuid(cleanId) ? `id.eq.${cleanId},${col}.eq.${cleanId}` : `${col}.eq.${cleanId}`;
};

const mapStatus = (rawStatus: any): AdvanceOrderStatus => {
  const s = String(rawStatus || '').toLowerCase();
  if (s === 'completed' || s === 'paid') return 'COMPLETED';
  if (s === 'cancelled' || s === 'canceled' || s === 'void') return 'CANCELLED';
  if (s === 'ready' || s === 'ready_for_delivery') return 'READY';
  return 'PENDING';
};

/** Reads every row of a query, 1,000 at a time (the most the server returns in one request). */
async function readAllPages(
  page: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>,
): Promise<{ rows: any[]; error: any }> {
  const SIZE = 1000;
  const rows: any[] = [];
  for (let from = 0; ; from += SIZE) {
    const { data, error } = await page(from, from + SIZE - 1);
    if (error) return { rows, error };
    rows.push(...(data || []));
    if (!data || data.length < SIZE) return { rows, error: null };
  }
}

/** Overlap when asking for changes: a bill saved in a slow transaction can carry a slightly older time. */
const CHANGE_OVERLAP_MS = 2 * 60 * 1000;

/** Bills changed since `since` (the cursor from the last call), bills to drop, and the next cursor. */
export type OrdersDelta = { orders: OrderWithRelations[]; removedIds: string[]; cursor: string | null; full: boolean };

/** Turns raw orders rows into the bills the screens show (advance holds that are not settled stay out). */
async function mapOrderRows(data: any[]): Promise<OrderWithRelations[]> {
  const visibleOrders = data.filter((o: any) => {
    const isAdvance = o.is_advance === true || o.order_type === 'ADVANCE';
    if (!isAdvance) return true; // Standard sale
    return String(o.status || '').toUpperCase() === 'COMPLETED'; // Completed advance order
  });

  const oldCreators = await creatorsFromStockLog(visibleOrders);

  return visibleOrders.map((o: any) => {
    let items: any[] = [];
    if (Array.isArray(o.items)) {
      items = o.items;
    } else if (typeof o.items === 'string') {
      try { items = JSON.parse(o.items); } catch { items = []; }
    }

    const mappedItems: OrderItemRow[] = items.map((it: any, idx: number) => ({
      id: String(it.id || `${o.id}-${idx}`),
      order_id: String(o.id),
      product_id: it.product_id ? String(it.product_id) : null,
      snapshot_name: it.name || it.product_name || 'Item',
      snapshot_price: Number(it.price || it.base_price || it.line_total || 0),
      quantity: Number(it.quantity || it.qty || 1),
      stock_item_id: it.stock_item_id ? String(it.stock_item_id) : null,
      price_tier_id: it.price_tier_id ? String(it.price_tier_id) : null,
      tier_qty_base: it.tier_qty_base != null ? Number(it.tier_qty_base) : null,
      sell_type: it.sell_type === 'LOOSE' || it.sell_type === 'PACKAGED' ? it.sell_type : null,
      unit: it.unit || null,              image_url: typeof it.image_url === 'string' ? it.image_url : null, ...lineTaxFields(it),
    }));

    const discount = Number(o.discount_amount ?? o.manual_discount_amount ?? 0);
    const total = Number(o.total || o.grand_total || 0);
    const rawSubtotal = Number(o.subtotal || (mappedItems.reduce((sum, it) => sum + (it.snapshot_price * it.quantity), 0)) || total);
    // Very old bills saved no GST amount: what the total has over the items, delivery aside, was GST.
    const overItems = Math.round((total - rawSubtotal - Number(o.delivery_charge || o.delivery_fee || 0)) * 100) / 100;
    const isGst = Boolean(
      Number(o.total_gst || o.gst_amount || 0) > 0 ||
      o.is_gst ||
      o.gst_enabled ||
      (o.gst_enabled == null && o.is_gst == null && total > 0 && rawSubtotal > 0 && overItems > 0)
    );
    const gstAmount = Number(
      o.total_gst ||
      o.gst_amount ||
      (isGst && overItems > 0 ? overItems : 0)
    );
    const subtotal = rawSubtotal > 0 && (rawSubtotal !== total || gstAmount === 0)
      ? rawSubtotal
      : (gstAmount > 0 ? total - gstAmount : total);
    const gstPercentage = Number(
      o.gst_percentage ||
      o.gst_rate ||
      (gstAmount > 0 && subtotal > 0 ? estimateGstPercent(gstAmount, total, o) : (isGst ? 18 : 0))
    );

    return {
      id: String(o.id),
      invoice_no: o.invoice_no || '',
      invoiceNo: o.invoice_no || '',
      customer_id: String(o.user_id || o.id),
      customer_name: saleCustomerName(o.customer_name),
      customer_phone: o.phone || '',
      customer_address: o.address || null,
      source: (o.order_mode || 'offline').toUpperCase() as 'ONLINE' | 'OFFLINE',
      status: (o.status || 'COMPLETED').toUpperCase() as 'COMPLETED' | 'PENDING',
      is_gst: isGst,
      subtotal,
      discount_type: String(o.manual_discount_type || '').toLowerCase() === 'percent' && metaToOrderFields(o).fields.manualDiscount !== undefined ? 'PERCENT' : 'FIXED',
      discount_value: String(o.manual_discount_type || '').toLowerCase() === 'percent' && metaToOrderFields(o).fields.manualDiscount !== undefined ? Number(o.manual_discount_value || 0) : discount,
      discount_amount: discount,
      gst_percentage: metaToOrderFields(o).gstPercentage || gstPercentage,
      gst_amount: gstAmount,
      delivery_fee: Number(o.delivery_charge || o.delivery_fee || 0),
      grand_total: total,
      total,
      cash_received: Number(o.cash_received ?? (Boolean(o.is_credit) ? 0 : total)),
      amount_paid: o.amount_paid ?? undefined,
      balance_due: o.balance_due ?? undefined,
      due_date: o.credit_due_date || o.due_date || null,
      split_cash: Number(metaToOrderFields(o).fields.split_cash) || 0,
      split_gpay: Number(metaToOrderFields(o).fields.split_gpay) || 0,
      ...metaToOrderFields(o).fields,
      created_by: metaToOrderFields(o).fields.created_by || oldCreators.get(String(o.invoice_no)) || null,
      payment_mode: (String(o.payment_mode || o.payment_method || 'CASH').toUpperCase()) as PaymentMode,
      bill_date: o.created_at || new Date().toISOString(),
      created_at: o.created_at || new Date().toISOString(),
      coupon_code: o.coupon_code || null,
      remarks: o.notes || o.remarks || null,
      reference_number: o.reference_number || null,
      quotation_no: (o.split_details && typeof o.split_details === 'object' && o.split_details.quotation_no) || null,
      quotation_id: (o.split_details && typeof o.split_details === 'object' && o.split_details.quotation_id) || null,
      is_credit: Boolean(o.is_credit || o.payment_mode === 'CREDIT' || o.payment_method === 'credit' || o.credit_status),
      credit_status: o.credit_status || (o.is_credit || o.payment_mode === 'CREDIT' || o.payment_method === 'credit' ? 'outstanding' : null),
      credit_due_date: o.credit_due_date || null,
      credit_paid_at: o.credit_paid_at || null,
      is_advance: Boolean(o.is_advance || o.order_type === 'ADVANCE'),
      order_type: o.order_type || null,
      items: mappedItems,
    };
  });
}

export const dbStore = {
  // â”€â”€ CATEGORIES â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  async listCategories(): Promise<Category[]> {
    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('categories')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true });

        if (!error && data && data.length > 0) {
          return data.map((c: any) => ({
            id: String(c.id),
            name: c.name_en || c.name || '',
            created_at: c.created_at || new Date().toISOString(),
            is_active: c.is_active !== false,
            sort_order: c.sort_order || 0,
          }));
        }
      } catch (err) {
        console.warn('Supabase categories fetch failed, falling back to local SQL:', err);
      }
    }

    try {
      const rows = await sql`SELECT * FROM categories ORDER BY name ASC`;
      return rows as Category[];
    } catch {
      return [];
    }
  },

  async addCategory(name: string): Promise<Category> {
    const trimmed = name.trim();
    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('categories')
          .insert({ name_en: trimmed, is_active: true })
          .select()
          .single();

        if (!error && data) {
          return {
            id: String(data.id),
            name: data.name_en || trimmed,
            created_at: data.created_at || new Date().toISOString(),
          };
        }
      } catch (err) {
        console.warn('Supabase category insert failed:', err);
      }
    }

    const id = uid();
    try {
      const rows = await sql`
        INSERT INTO categories (id, name)
        VALUES (${id}, ${trimmed})
        ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
        RETURNING *
      `;
      return rows[0] as Category;
    } catch {
      return { id, name: trimmed, created_at: new Date().toISOString() };
    }
  },

  async updateCategory(id: string, name: string): Promise<Category | null> {
    const trimmed = name.trim();
    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('categories')
          .update({ name_en: trimmed })
          .eq('id', id)
          .select()
          .single();

        if (!error && data) {
          return {
            id: String(data.id),
            name: data.name_en || trimmed,
            created_at: data.created_at,
          };
        }
      } catch (err) {
        console.warn('Supabase category update failed:', err);
      }
    }

    try {
      const rows = await sql`UPDATE categories SET name = ${trimmed} WHERE id = ${id} RETURNING *`;
      return rows.length > 0 ? (rows[0] as Category) : null;
    } catch {
      return null;
    }
  },

  async deleteCategory(id: string): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        await supabase.from('categories').update({ is_active: false }).eq('id', id);
        return;
      } catch (err) {
        console.warn('Supabase category delete failed:', err);
      }
    }

    try {
      await sql`DELETE FROM categories WHERE id = ${id}`;
    } catch {
      // ignore
    }
  },

  // â”€â”€ PRODUCTS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  async listProducts(): Promise<Product[]> {
    const isPseudo = (name: string) => {
      const n = (name || '').toLowerCase().trim();
      return n.includes('(full package') ||
        n === 'basics course' ||
        n === 'diploma course' ||
        n === 'fashion designing diploma' ||
        n === 'blouse only course' ||
        n === 'salwar only course';
    };

    // Brochure catalogue acts as authoritative fallback / merge source
    const brochureFallback: Product[] = BROCHURE_CATALOGUE_ITEMS.map(item => catalogItemToProduct(item) as unknown as Product);

    if (isSupabaseConfigured) {
      try {
        let { data, error } = await supabase
          .from('products')
          .select(PRODUCT_SELECT_WITH_TIERS)
          .eq('is_active', true)
          .order('name', { ascending: true });
        if (error && isMissingPricingSchema(error)) {
          ({ data, error } = await supabase
            .from('products')
            .select(PRODUCT_SELECT_WITH_OPTIONS)
            .eq('is_active', true)
            .order('name', { ascending: true }));
        }
        if (error && isMissingInventorySchema(error)) {
          console.warn(INVENTORY_MIGRATION_HINT);
          ({ data, error } = await supabase
            .from('products')
            .select('*')
            .eq('is_active', true)
            .order('name', { ascending: true }));
        }

        if (!error && data) {
          const normalized: Product[] = data
            .filter((p: any) => !isPseudo(p.name))
            .map((p: any) => ({
              id: String(p.id),
              name: p.name || '',
              description: p.description || null,
              category: p.category || '',
              gst_rate: p.gst_rate === null || p.gst_rate === undefined ? null : Number(p.gst_rate),
              gst_mode: p.gst_mode === 'exclusive' || p.gst_mode === 'inclusive' ? p.gst_mode : null,
              hsn_code: p.hsn_code || null,
              // selling_price: prefer price column first (direct fee), fall back to offer_price
              selling_price: Number(p.price || p.offer_price || 0),
              sku: p.sku || `SKU-${p.id}`,
              stock_quantity: Number(p.stock_quantity ?? p.stock ?? 0),
              low_stock_alert: Number(p.low_stock_alert || 5),
              purchase_price: Number(p.purchase_price || 0),
              price: Number(p.price || 0),
              offer_price: p.offer_price ? Number(p.offer_price) : null,
              unit: p.unit || 'Pattern',
              unit_label: p.unit_label || p.duration || 'Pattern',
              item_type: p.item_type || 'service',
              is_active: p.is_active !== false,
              created_at: p.created_at || new Date().toISOString(),
              image_url: p.image_url || p.image || null,
              ...productExtras(p),
            }));

          // Merge: add brochure items not yet in Supabase (by SKU / name)
          const existingSkus = new Set(normalized.map(p => (p.sku || '').toUpperCase()));
          const existingNames = new Set(normalized.map(p => p.name.toLowerCase().trim()));
          const merged = [...normalized];
          for (const bp of brochureFallback) {
            if (
              !existingSkus.has((bp.sku || '').toUpperCase()) &&
              !existingNames.has(bp.name.toLowerCase().trim())
            ) {
              merged.push(bp);
            }
          }
          return merged;
        }
      } catch (err) {
        console.warn('Supabase products fetch failed, falling back to brochure catalogue:', err);
      }
    }

    // Local SQL fallback (dev / offline)
    try {
      const rows = await sql`SELECT * FROM products ORDER BY name ASC`;
      if ((rows as any[]).length > 0) {
        return (rows as Product[]).filter(p => !isPseudo(p.name));
      }
    } catch {
      // ignore
    }

    // Last resort: serve brochure directly
    return brochureFallback;
  },

  // â”€â”€ SEED CATALOGUE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  /**
   * Upserts all official course categories + individual pattern items into Supabase.
   * Removes pseudo-packages and sets the exact category fee to every pattern item.
   * Returns { categoriesSeeded, productsSeeded, duplicatesRemoved, errors }
   */
  async seedCatalog(): Promise<{ categoriesSeeded: number; productsSeeded: number; duplicatesRemoved: number; errors: string[] }> {
    const errors: string[] = [];
    let categoriesSeeded = 0;
    let productsSeeded = 0;
    let duplicatesRemoved = 0;

    if (!isSupabaseConfigured) {
      return { categoriesSeeded, productsSeeded, duplicatesRemoved, errors: ['Supabase not configured'] };
    }

    // 1. Upsert categories
    const categoryRows = OFFICIAL_COURSE_CATEGORIES
      .filter(c => c !== 'ALL')
      .map((name, idx) => ({ name_en: name, name_ta: '', is_active: true, sort_order: idx + 1 }));

    try {
      const { error } = await supabase
        .from('categories')
        .upsert(categoryRows, { onConflict: 'name_en', ignoreDuplicates: false });
      if (error) errors.push(`Categories: ${error.message}`);
      else categoriesSeeded = categoryRows.length;
    } catch (e: any) {
      errors.push(`Categories exception: ${e?.message}`);
    }

    // 2. Remove artificial course package pseudo-rows from products & inventory
    try {
      const pseudoNames = [
        'Basics Course', 'Basics Course (Full Package - 2 Months)', 'Basics Course (Full Package)',
        'Diploma Course', 'Diploma Course (Full Package - 3 Months)', 'Diploma Course (Full Package)',
        'Fashion Designing Diploma', 'Fashion Designing Diploma (Full Package - 5 Months)', 'Fashion Designing Diploma (Full Package)',
        'Blouse Only Course', 'Blouse Only Course (Full Package - 1 Month)', 'Blouse Only Course (Full Package)',
        'Salwar Only Course', 'Salwar Only Course (Full Package - 1 Month)', 'Salwar Only Course (Full Package)'
      ];
      await supabase.from('products').delete().in('name', pseudoNames);
      await supabase.from('products').delete().in('sku', ['BLOUSE-PKG', 'SALWAR-PKG', 'BASICS-PKG', 'DIPLOMA-PKG', 'FD-PKG']);
      try {
        await supabase.from('inventory').delete().in('name', pseudoNames);
      } catch {}
    } catch (e: any) {
      errors.push(`Pseudo-package cleanup: ${e?.message}`);
    }

    // 3. Update existing items in Supabase to official category pricing & duration
    try {
      await supabase.from('products').update({ price: 10000, offer_price: 10000, unit_label: '1 Month' }).ilike('category', 'BLOUSE ONLY');
      await supabase.from('products').update({ price: 10000, offer_price: 10000, unit_label: '1 Month' }).ilike('category', 'SALWAR ONLY');
      await supabase.from('products').update({ price: 8000, offer_price: 8000, unit_label: '2 Months' }).ilike('category', 'BASICS');
      await supabase.from('products').update({ price: 25000, offer_price: 25000, unit_label: '3 Months' }).ilike('category', 'DIPLOMA');
      await supabase.from('products').update({ price: 50000, offer_price: 50000, unit_label: '5 Months' }).ilike('category', 'FASHION DESIGNING DIPLOMA');

      try {
        await supabase.from('inventory').update({ price: 10000, duration: '1 Month' }).ilike('category', 'BLOUSE ONLY');
        await supabase.from('inventory').update({ price: 10000, duration: '1 Month' }).ilike('category', 'SALWAR ONLY');
        await supabase.from('inventory').update({ price: 8000, duration: '2 Months' }).ilike('category', 'BASICS');
        await supabase.from('inventory').update({ price: 25000, duration: '3 Months' }).ilike('category', 'DIPLOMA');
        await supabase.from('inventory').update({ price: 50000, duration: '5 Months' }).ilike('category', 'FASHION DESIGNING DIPLOMA');
      } catch {}
    } catch (e: any) {
      errors.push(`Category fee updates: ${e?.message}`);
    }

    // 4. Deduplicate existing products by SKU / name (keep lowest id)
    try {
      const { data: allProds } = await supabase
        .from('products')
        .select('id, sku, name')
        .order('id', { ascending: true });

      if (allProds && allProds.length > 0) {
        const seenSkus = new Map<string, string>();
        const seenNames = new Map<string, string>();
        const toDelete: string[] = [];

        for (const p of allProds) {
          const skuKey = String(p.sku || '').toUpperCase().trim();
          const nameKey = String(p.name || '').toLowerCase().trim();
          const id = String(p.id);

          if (skuKey && seenSkus.has(skuKey)) {
            toDelete.push(id);
          } else if (skuKey) {
            seenSkus.set(skuKey, id);
          } else if (nameKey && seenNames.has(nameKey)) {
            toDelete.push(id);
          } else if (nameKey) {
            seenNames.set(nameKey, id);
          }
        }

        if (toDelete.length > 0) {
          const { error: delErr } = await supabase
            .from('products')
            .delete()
            .in('id', toDelete);
          if (!delErr) duplicatesRemoved = toDelete.length;
          else errors.push(`Dedup: ${delErr.message}`);
        }
      }
    } catch (e: any) {
      errors.push(`Dedup exception: ${e?.message}`);
    }

    // 5. Upsert brochure pattern items with exact category fee and duration
    const productRows = BROCHURE_CATALOGUE_ITEMS.map(item => ({
      name: item.name,
      category: item.category,
      price: item.price,
      offer_price: item.price,
      purchase_price: 0,
      gst_percent: 0,
      sku: item.id.toUpperCase(),
      unit: item.unit,
      unit_label: item.duration,
      stock_quantity: 999,
      stock: 999,
      low_stock_alert: 5,
      is_active: true,
      item_type: 'service',
      description: `${item.category} â€¢ ${item.duration}`,
    }));

    try {
      const { error: upsertErr } = await supabase
        .from('products')
        .upsert(productRows, { onConflict: 'sku', ignoreDuplicates: false });

      if (upsertErr) {
        // Fallback: update price where name matches, or insert missing
        for (const row of productRows) {
          await supabase
            .from('products')
            .update({ price: row.price, offer_price: row.offer_price, unit_label: row.unit_label })
            .ilike('name', row.name);
        }
        productsSeeded = productRows.length;
      } else {
        productsSeeded = productRows.length;
      }
    } catch (e: any) {
      errors.push(`Products exception: ${e?.message}`);
    }

    return { categoriesSeeded, productsSeeded, duplicatesRemoved, errors };
  },

  async getProduct(id: string): Promise<Product | null> {
    if (isSupabaseConfigured) {
      try {
        let { data, error } = await supabase
          .from('products')
          .select(PRODUCT_SELECT_WITH_TIERS)
          .eq('id', id)
          .single();
        if (error && isMissingPricingSchema(error)) {
          ({ data, error } = await supabase.from('products').select(PRODUCT_SELECT_WITH_OPTIONS).eq('id', id).single());
        }
        if (error && isMissingInventorySchema(error)) {
          ({ data, error } = await supabase.from('products').select('*').eq('id', id).single());
        }

        if (!error && data) {
          return {
            id: String(data.id),
            name: data.name,
            description: data.description || null,
            category: data.category,
            gst_rate: data.gst_rate === null || data.gst_rate === undefined ? null : Number(data.gst_rate),
            gst_mode: data.gst_mode === 'exclusive' || data.gst_mode === 'inclusive' ? data.gst_mode : null,
            hsn_code: data.hsn_code || null,
            selling_price: Number(data.price || data.offer_price || 0),
            sku: data.sku,
            stock_quantity: Number(data.stock_quantity ?? data.stock ?? 0),
            low_stock_alert: Number(data.low_stock_alert || 5),
            purchase_price: Number(data.purchase_price || 0),
            price: Number(data.price || 0),
            offer_price: data.offer_price ? Number(data.offer_price) : null,
            unit: data.unit,
            unit_label: data.unit_label,
            item_type: data.item_type,
            is_active: data.is_active !== false,
            created_at: data.created_at,
            ...productExtras(data),
          };
        }
      } catch (err) {
        console.warn('Supabase getProduct failed:', err);
      }
    }

    try {
      const rows = await sql`SELECT * FROM products WHERE id = ${id}`;
      return rows.length > 0 ? (rows[0] as Product) : null;
    } catch {
      return null;
    }
  },

  async addProduct(input: {
    name: string;
    description: string | null;
    category: string;
    gst_rate: number;
    hsn_code: string | null;
    selling_price: number;
    sku?: string;
    stock_quantity?: number;
    low_stock_alert?: number;
    purchase_price?: number;
    item_type?: 'product' | 'service';
    barcode?: string | null;
    name_ta?: string | null;
    variants?: ProductVariant[];
    show_in_billing?: boolean;
  }): Promise<Product> {
    const sku = input.sku || `BB-${Date.now().toString().slice(-6)}`;
    const stockQuantity = Number(input.stock_quantity ?? 999);
    const lowStockAlert = Number(input.low_stock_alert ?? 5);
    const purchasePrice = Number(input.purchase_price ?? 0);
    const sellingPrice = Number(input.selling_price ?? 0);

    if (isSupabaseConfigured) {
      try {
        const row: Record<string, any> = {
          name: input.name,
          description: input.description || '',
          category: input.category,
          price: sellingPrice,
          offer_price: sellingPrice,
          purchase_price: purchasePrice,
          gst_percent: input.gst_rate || 0,
          sku,
          stock_quantity: stockQuantity,
          stock: stockQuantity,
          low_stock_alert: lowStockAlert,
          item_type: input.item_type || 'product',
          is_active: true,
          barcode: input.barcode || null,
          name_ta: input.name_ta || null,
          variants: input.variants || [],
          show_in_billing: input.show_in_billing !== false,
        };
        let { data, error } = await supabase.from('products').insert(row).select().single();
        if (error && isMissingColumnError(error)) {
          console.warn('products: extra columns missing — run supabase_product_details_migration.sql');
          ({ data, error } = await supabase
            .from('products')
            .insert(withoutExtraColumns(row))
            .select()
            .single());
        }

        if (!error && data) {
          await logStockDiff(
            String(data.id),
            { stock: 0, variants: [] },
            { stock: Number(data.stock_quantity || 0), variants: parseVariants(data.variants) },
            'OPENING',
          );
          return {
            id: String(data.id),
            name: data.name,
            description: data.description || null,
            category: data.category,
            gst_rate: Number(data.gst_percent || 0),
            hsn_code: data.sku || null,
            selling_price: Number(data.price || 0),
            sku: data.sku,
            stock_quantity: Number(data.stock_quantity || 0),
            low_stock_alert: Number(data.low_stock_alert || 5),
            purchase_price: Number(data.purchase_price || 0),
            item_type: data.item_type || 'product',
            created_at: data.created_at || new Date().toISOString(),
            ...productExtras(data),
          };
        }
      } catch (err) {
        console.warn('Supabase addProduct failed:', err);
      }
    }

    const id = uid();
    try {
      const rows = await sql`
        INSERT INTO products (id, name, description, category, gst_rate, hsn_code, selling_price)
        VALUES (
          ${id}, ${input.name}, ${input.description}, ${input.category},
          ${input.gst_rate}, ${input.hsn_code || sku}, ${sellingPrice}
        )
        RETURNING *
      `;
      return rows[0] as Product;
    } catch {
      return {
        id,
        name: input.name,
        description: input.description,
        category: input.category,
        gst_rate: input.gst_rate,
        hsn_code: input.hsn_code || sku,
        selling_price: sellingPrice,
        sku,
        stock_quantity: stockQuantity,
        created_at: new Date().toISOString(),
      };
    }
  },

  async updateProduct(id: string, patch: Partial<Product>): Promise<Product | null> {
    if (isSupabaseConfigured) {
      try {
        // Remember the stock before a form edit so the change is logged.
        const touchesStock = patch.stock_quantity !== undefined || patch.variants !== undefined;
        const { data: previous } = touchesStock
          ? await supabase.from('products').select('*').eq('id', id).single()
          : { data: null };
        const payload: Record<string, any> = {};
        if (patch.name !== undefined) payload.name = patch.name;
        if (patch.description !== undefined) payload.description = patch.description;
        if (patch.category !== undefined) payload.category = patch.category;
        if (patch.gst_rate !== undefined) payload.gst_percent = patch.gst_rate;
        if (patch.selling_price !== undefined) {
          payload.price = patch.selling_price;
          payload.offer_price = patch.selling_price;
        }
        if (patch.sku !== undefined) payload.sku = patch.sku;
        if (patch.stock_quantity !== undefined) {
          payload.stock_quantity = patch.stock_quantity;
          payload.stock = patch.stock_quantity;
        }
        if (patch.low_stock_alert !== undefined) payload.low_stock_alert = patch.low_stock_alert;
        if (patch.purchase_price !== undefined) payload.purchase_price = patch.purchase_price;
        if (patch.is_active !== undefined) payload.is_active = patch.is_active;
        if (patch.barcode !== undefined) payload.barcode = patch.barcode;
        if (patch.name_ta !== undefined) payload.name_ta = patch.name_ta;
        if (patch.variants !== undefined) payload.variants = patch.variants;
        if (patch.show_in_billing !== undefined) payload.show_in_billing = patch.show_in_billing;

        let { data, error } = await supabase
          .from('products')
          .update(payload)
          .eq('id', id)
          .select()
          .single();
        if (error && isMissingColumnError(error)) {
          console.warn('products: extra columns missing — run supabase_product_details_migration.sql');
          ({ data, error } = await supabase
            .from('products')
            .update(withoutExtraColumns(payload))
            .eq('id', id)
            .select()
            .single());
        }

        if (!error && data) {
          if (previous) {
            await logStockDiff(
              id,
              { stock: Number(previous.stock_quantity || 0), variants: parseVariants(previous.variants) },
              { stock: Number(data.stock_quantity || 0), variants: parseVariants(data.variants) },
              'EDIT',
            );
          }
          return {
            id: String(data.id),
            name: data.name,
            description: data.description || null,
            category: data.category,
            gst_rate: Number(data.gst_percent || 0),
            hsn_code: data.sku,
            selling_price: Number(data.price || data.offer_price || 0),
            sku: data.sku,
            stock_quantity: Number(data.stock_quantity || 0),
            low_stock_alert: Number(data.low_stock_alert || 5),
            purchase_price: Number(data.purchase_price || 0),
            item_type: data.item_type || 'product',
            created_at: data.created_at,
            ...productExtras(data),
          };
        }
      } catch (err) {
        console.warn('Supabase updateProduct failed:', err);
      }
    }

    try {
      if (patch.name !== undefined) await sql`UPDATE products SET name = ${patch.name} WHERE id = ${id}`;
      if (patch.description !== undefined) await sql`UPDATE products SET description = ${patch.description} WHERE id = ${id}`;
      if (patch.category !== undefined) await sql`UPDATE products SET category = ${patch.category} WHERE id = ${id}`;
      if (patch.gst_rate !== undefined) await sql`UPDATE products SET gst_rate = ${patch.gst_rate} WHERE id = ${id}`;
      if (patch.hsn_code !== undefined) await sql`UPDATE products SET hsn_code = ${patch.hsn_code} WHERE id = ${id}`;
      if (patch.selling_price !== undefined) await sql`UPDATE products SET selling_price = ${patch.selling_price} WHERE id = ${id}`;

      const rows = await sql`SELECT * FROM products WHERE id = ${id}`;
      return rows.length > 0 ? (rows[0] as Product) : null;
    } catch {
      return null;
    }
  },

  /**
   * Saves a product and its selling options (Loose / package sizes) together.
   * New options get their opening stock (logged as OPENING); existing options keep their
   * stock and barcode - stock changes go through adjustStockItem / packStock.
   * Throws a readable error; a brand-new product row is removed again if its options fail.
   */
  async saveProductWithOptions(input: {
    id?: string | null;
    name: string;
    description: string | null;
    category: string;
    name_ta?: string | null;
    show_in_billing?: boolean;
    stock_items: StockItemInput[];
    actor?: string | null;
    /** HSN code (digits only); GST rate % and mode. gst_rate null = use the shop default in billing. */
    hsn_code?: string | null;
    gst_rate?: number | null;
    gst_mode?: 'inclusive' | 'exclusive' | null;
  }): Promise<Product> {
    if (!isSupabaseConfigured) throw new Error('Database is not connected.');
    if (!input.name.trim()) throw new Error('Product name is required.');
    const hsn = (input.hsn_code || '').replace(/\s/g, '');
    if (hsn && !/^[0-9]{2,8}$/.test(hsn)) throw new Error('HSN code must be 2 to 8 digits (for example 0910 or 09103020).');
    if (input.gst_rate !== undefined && input.gst_rate !== null && !(Number(input.gst_rate) >= 0 && Number(input.gst_rate) <= 100)) {
      throw new Error('GST rate must be between 0 and 100%.');
    }
    if (!input.stock_items.length) throw new Error('Add at least one selling option (Loose or a package size).');
    // One product is Loose or Packaged, never both: checked here too, whatever the form sent, before anything is written.
    const typeOf = (t: unknown) => String(t || '').toUpperCase() as SellType;
    const nextTypes = input.stock_items.map((i) => typeOf(i.sell_type));
    if (nextTypes.some((t) => t !== 'LOOSE' && t !== 'PACKAGED')) throw new Error('Selling type must be Loose or Packaged.');
    let savedTypes: SellType[] = [];
    if (input.id) {
      const { data, error } = await supabase.from('product_stock_items').select('sell_type').eq('product_id', input.id).eq('is_active', true);
      if (error) throw new Error(friendlyStockError(error));
      savedTypes = (data || []).map((r) => typeOf(r.sell_type));
    }
    const typeProblem = sellTypeProblem(nextTypes, savedTypes);
    if (typeProblem) throw new Error(typeProblem);
    const prices = input.stock_items.map((i) => Number(i.selling_price) || 0).filter((n) => n > 0);
    const costs = input.stock_items.map((i) => Number(i.cost_price) || 0).filter((n) => n > 0);
    const lowest = (list: number[]) => (list.length ? Math.min(...list) : 0);
    const row: Record<string, any> = {
      name: input.name.trim(),
      description: input.description || '',
      category: input.category || 'General',
      price: lowest(prices),
      offer_price: lowest(prices),
      purchase_price: lowest(costs),
      name_ta: input.name_ta || null,
      show_in_billing: input.show_in_billing !== false,
    };
    if (input.hsn_code !== undefined) row.hsn_code = hsn || null;
    if (input.gst_rate !== undefined) {
      row.gst_rate = input.gst_rate === null ? null : Math.round(Number(input.gst_rate) * 100) / 100;
      row.gst_percent = input.gst_rate === null ? 0 : row.gst_rate; // older screens read this one
      row.gst_mode = input.gst_rate === null ? null : input.gst_mode === 'exclusive' ? 'exclusive' : 'inclusive';
    }
    const usesNewColumns = 'hsn_code' in row || 'gst_rate' in row ||
      input.stock_items.some((i) => (i.wholesale_price ?? null) !== null || (i.wholesale_tiers?.length ?? 0) > 0);
    if (usesNewColumns) {
      // HSN / GST / wholesale need the 2026-12-20 update: check first so nothing is half-saved.
      const probe = await supabase.from('product_stock_items').select('wholesale_price').limit(1);
      const probe2 = probe.error ? probe : await supabase.from('products').select('hsn_code, gst_rate, gst_mode').limit(1);
      if (probe2.error) throw new Error(/column|schema cache|wholesale|hsn|gst_/i.test(probe2.error.message || '') ? RETAIL_WHOLESALE_MIGRATION_HINT : probe2.error.message);
    }

    // Photos are links to this shop's own product-images bucket only (that bucket enforces 5 MB + JPG / PNG / WEBP).
    const photoBase = supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl('x').data.publicUrl.replace(/x$/, '');
    for (const i of input.stock_items) {
      for (const url of [i.image_url, ...(i.price_tiers || []).map((t) => t.image_url), ...(i.wholesale_tiers || []).map((t) => t.image_url)]) {
        if (url && (!url.startsWith(photoBase) || url.length > 2048)) throw new Error('One of the variant images is not a valid uploaded image. Remove it and upload it again.');
      }
    }
    // Photos need the image columns; check before anything is written so nothing is half-saved.
    if (input.stock_items.some((i) => i.image_url || (i.price_tiers || []).some((t) => t.image_url))) {
      const probe = await supabase.from('product_price_tiers').select('image_url').limit(1);
      const probe2 = probe.error ? probe : await supabase.from('product_stock_items').select('image_url').limit(1);
      if (probe2.error) throw new Error(/image_url|column|schema cache/i.test(probe2.error.message || '') ? VARIANT_IMAGES_MIGRATION_HINT : probe2.error.message);
    }

    let productId = input.id || null;
    let created = false;
    if (productId) {
      const { error } = await supabase.from('products').update(row).eq('id', productId);
      if (error) throw new Error(error.message);
    } else {
      const { data, error } = await supabase
        .from('products')
        .insert({
          ...row,
          sku: `AP-${Date.now().toString().slice(-6)}`,
          gst_percent: 0,
          stock_quantity: 0,
          stock: 0,
          low_stock_alert: 0,
          item_type: 'product',
          is_active: true,
          variants: [],
        })
        .select('id')
        .single();
      if (error || !data) throw new Error(error?.message || 'Could not save the product.');
      productId = String(data.id);
      created = true;
    }

    const { data: savedItems, error: optErr } = await supabase.rpc('rnr_save_stock_items', {
      p_product_id: productId,
      p_items: input.stock_items,
      p_actor: input.actor || null,
    });
    // An older database ignores the pricing fields; never let fixed prices disappear silently.
    if (
      !optErr &&
      input.stock_items.some((i) => i.pricing_mode === 'FIXED') &&
      Array.isArray(savedItems) &&
      savedItems.length > 0 &&
      !('pricing_mode' in (savedItems[0] as object))
    ) {
      throw new Error(PRICING_MIGRATION_HINT);
    }
    if (optErr) {
      if (created) {
        // Nothing references the new row yet (the options call rolled back): remove it again.
        await supabase.from('products').delete().eq('id', productId);
      }
      throw new Error(friendlyStockError(optErr));
    }
    const saved = await this.getProduct(productId);
    if (!saved) throw new Error('Saved, but the product could not be reloaded. Refresh the page.');
    return saved;
  },

  /** Supplier receipt, customer / supplier return, damage or recount on one selling option. */
  async adjustStockItem(input: {
    itemId: string;
    type: StockAdjustType;
    qtyBase: number;
    reference?: string | null;
    notes?: string | null;
    actor?: string | null;
    key: string;
  }): Promise<{ duplicate: boolean }> {
    if (!isSupabaseConfigured) throw new Error('Database is not connected.');
    const { data, error } = await supabase.rpc('rnr_adjust_stock', {
      p_item_id: input.itemId,
      p_type: input.type,
      p_qty: input.qtyBase,
      p_reference: input.reference || null,
      p_notes: input.notes || null,
      p_actor: input.actor || null,
      p_key: input.key,
    });
    if (error) throw new Error(friendlyStockError(error));
    return { duplicate: Boolean((data as { duplicate?: boolean } | null)?.duplicate) };
  },

  /** Packs loose stock into packs of the same product (all-or-nothing). */
  async packStock(input: {
    looseItemId: string;
    packItemId: string;
    packs: number;
    notes?: string | null;
    actor?: string | null;
    key: string;
  }): Promise<{ duplicate: boolean }> {
    if (!isSupabaseConfigured) throw new Error('Database is not connected.');
    const { data, error } = await supabase.rpc('rnr_pack_stock', {
      p_loose_item_id: input.looseItemId,
      p_pack_item_id: input.packItemId,
      p_packs: input.packs,
      p_notes: input.notes || null,
      p_actor: input.actor || null,
      p_key: input.key,
    });
    if (error) throw new Error(friendlyStockError(error));
    return { duplicate: Boolean((data as { duplicate?: boolean } | null)?.duplicate) };
  },

  async deleteProduct(id: string): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        await supabase.from('products').update({ is_active: false }).eq('id', id);
        return;
      } catch (err) {
        console.warn('Supabase deleteProduct failed:', err);
      }
    }

    try {
      await sql`DELETE FROM products WHERE id = ${id}`;
    } catch {
      // ignore
    }
  },

  // â”€â”€ INVENTORY ADJUSTMENT & LOGS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  /** Stock-adjust dialog for one variant: set its count, keep the total in step, log why. */
  async setVariantStock(input: {
    productId: string;
    variantId: string;
    newStock: number;
    type: 'RESTOCK' | 'RETURN' | 'DAMAGE' | 'CORRECTION';
    note?: string | null;
  }): Promise<void> {
    if (!isSupabaseConfigured) throw new Error('Database is not configured');
    const { data: prod, error } = await supabase.from('products').select('*').eq('id', input.productId).single();
    if (error || !prod) throw new Error('Product not found — refresh and try again.');
    const variants = parseVariants(prod.variants);
    const variant = variants.find((v) => v.id === input.variantId);
    if (!variant) throw new Error('That variant no longer exists — refresh and try again.');
    const before = variant.stock;
    variant.stock = Math.max(0, Math.floor(Number(input.newStock) || 0));
    const total = variants.reduce((sum, v) => sum + v.stock, 0);
    const { error: upErr } = await supabase
      .from('products')
      .update({ variants, stock_quantity: total, stock: total })
      .eq('id', input.productId);
    if (upErr) throw new Error(upErr.message);
    await logStockMovement({
      productId: input.productId,
      type: input.type,
      variantName: variant.name,
      before,
      after: variant.stock,
      note: input.note || 'Manual stock adjustment',
    });
  },

  async adjustStock(input: {
    productId: string | number;
    adjustment: number;
    reason: string;
    referenceId?: string;
    oldQuantity: number;
    newQuantity: number;
  }): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        // Update product stock
        await supabase
          .from('products')
          .update({
            stock_quantity: input.newQuantity,
            stock: input.newQuantity,
          })
          .eq('id', input.productId);

        // Record in inventory_logs
        await supabase.from('inventory_logs').insert({
          product_id: input.productId,
          old_quantity: input.oldQuantity,
          new_quantity: input.newQuantity,
          adjustment: input.adjustment,
          reason: input.reason,
          reference_id: input.referenceId || null,
        });
        return;
      } catch (err) {
        console.warn('Supabase adjustStock failed:', err);
      }
    }

    try {
      await sql`UPDATE products SET stock_quantity = ${input.newQuantity} WHERE id = ${String(input.productId)}`;
    } catch {
      // ignore
    }
  },

  // â”€â”€ CUSTOMERS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  async upsertCustomer(name: string, phone: string, address?: string | null): Promise<Customer> {
    const id = uid();
    try {
      const rows = await sql`
        INSERT INTO customers (id, name, phone, address)
        VALUES (${id}, ${name}, ${phone}, ${address || null})
        ON CONFLICT (phone) DO UPDATE SET name = EXCLUDED.name, address = EXCLUDED.address
        RETURNING *
      `;
      return rows[0] as Customer;
    } catch {
      return { id, name, phone, address: address || null, created_at: new Date().toISOString() };
    }
  },

  // â”€â”€ ORDERS & POS BILLING â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  async orderIdExists(id: string): Promise<boolean> {
    if (isSupabaseConfigured) {
      try {
        const { data } = await supabase
          .from('orders')
          .select('id, invoice_no')
          .or(keyFilter(id))
          .limit(1);
        if (data && data.length > 0) return true;
      } catch {
        // fallback
      }
    }

    try {
      const rows = await sql`SELECT 1 FROM orders WHERE id = ${id} LIMIT 1`;
      return rows.length > 0;
    } catch {
      return false;
    }
  },

  async listOrdersWithRelations(): Promise<OrderWithRelations[]> {
    if (isSupabaseConfigured) {
      try {
        // The server hands out at most 1,000 rows a request: read in pages so no old bill drops out.
        const { rows: data, error } = await readAllPages((from, to) =>
          supabase.from('orders').select('*').order('created_at', { ascending: false }).order('id').range(from, to),
        );

        if (!error && data.length > 0) {
          // Client-side filter: Exclude active advance orders (PENDING / READY / CANCELLED),
          // show all regular sales AND advance orders that reached COMPLETED status
          return await mapOrderRows(data);
        }
      } catch (err) {
        console.warn('Supabase orders fetch failed, falling back to local SQL:', err);
      }
    }

    try {
      const orders = await sql`
        SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address
        FROM orders o
        JOIN customers c ON c.id = o.customer_id
        WHERE (o.order_type IS NULL OR o.order_type != 'ADVANCE' OR UPPER(o.status) = 'COMPLETED')
        ORDER BY o.created_at DESC
      `;

      if (orders.length === 0) return [];

      const orderIds = orders.map((o: any) => o.id);
      const items = await sql`
        SELECT * FROM order_items
        WHERE order_id = ANY(${orderIds})
      `;

      return orders.map((o: any) => ({
        ...o,
        is_advance: Boolean(o.is_advance || o.order_type === 'ADVANCE'),
        order_type: o.order_type || null,
        items: items.filter((i: any) => i.order_id === o.id) as OrderItemRow[],
      })) as OrderWithRelations[];
    } catch {
      return [];
    }
  },

  /**
   * The bill list for a screen that already has it: only bills changed since `since`, and the ids
   * of bills deleted or no longer shown. With no `since` (first load), an old one, or a database
   * without the 2026-12-30_reduce_egress.sql update, it sends every bill instead.
   */
  async listOrdersDelta(since: string | null): Promise<OrdersDelta> {
    // Taken before reading, a little in the past, so a bill saved meanwhile is still asked for next time.
    const nowCursor = () => new Date(Date.now() - 60_000).toISOString();
    const fullList = async (): Promise<OrdersDelta> => {
      let cursor: string | null = null;
      if (isSupabaseConfigured) {
        // No deletion log yet (update not run): no cursor, so every refresh keeps sending the full list.
        const probe = await supabase.from('deleted_rows').select('id').limit(1);
        cursor = probe.error ? null : nowCursor();
      }
      return { orders: await this.listOrdersWithRelations(), removedIds: [], cursor, full: true };
    };

    const sinceMs = since ? Date.parse(since) : NaN;
    if (!isSupabaseConfigured || !Number.isFinite(sinceMs) || Date.now() - sinceMs > 7 * 24 * 3600 * 1000) return fullList();
    const from = new Date(sinceMs - CHANGE_OVERLAP_MS).toISOString();
    const next = nowCursor();
    try {
      const [changed, deleted] = await Promise.all([
        readAllPages((a, b) => supabase.from('orders').select('*').gt('updated_at', from).order('updated_at').order('id').range(a, b)),
        supabase.from('deleted_rows').select('row_id, deleted_at').eq('table_name', 'orders').gt('deleted_at', from).limit(5000),
      ]);
      if (changed.error || deleted.error) return fullList();
      const orders = changed.rows.length ? await mapOrderRows(changed.rows) : [];
      const shown = new Set(orders.map((o) => o.id));
      const removedIds = [
        ...changed.rows.map((r: any) => String(r.id)).filter((id: string) => !shown.has(id)),
        ...(deleted.data || []).map((r: any) => String(r.row_id)),
      ];
      return { orders, removedIds, cursor: next, full: false };
    } catch {
      return fullList();
    }
  },

  async getOrderWithRelations(id: string): Promise<OrderWithRelations | null> {
    const rawId = decodeURIComponent(String(id || '')).trim();
    const cleanId = rawId.replace(/^#/, '').trim();
    const strippedInv = cleanId.replace(/^INV-?/i, '').trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
    const isNumeric = /^\d+$/.test(cleanId);

    if (isSupabaseConfigured) {
      try {
        let row: any = null;

        // 1. Exact match on invoice_no
        if (!row && cleanId) {
          const { data, error } = await supabase
            .from('orders')
            .select('*')
            .eq('invoice_no', cleanId)
            .maybeSingle();
          if (!error && data) row = data;
        }

        // 2. Try prefix 'INV-' if not present
        if (!row && cleanId && !cleanId.startsWith('INV-')) {
          const { data, error } = await supabase
            .from('orders')
            .select('*')
            .eq('invoice_no', `INV-${cleanId}`)
            .maybeSingle();
          if (!error && data) row = data;
        }

        // 3. Try invoice_number or order_number column
        if (!row && cleanId) {
          try {
            const { data } = await supabase
              .from('orders')
              .select('*')
              .or(`invoice_number.eq.${cleanId},order_number.eq.${cleanId}`)
              .maybeSingle();
            if (data) row = data;
          } catch {}
        }

        // 4. Try UUID match on id column if valid UUID
        if (!row && isUuid) {
          const { data } = await supabase
            .from('orders')
            .select('*')
            .eq('id', cleanId)
            .maybeSingle();
          if (data) row = data;
        }

        // 5. Try numeric match on id column if numeric
        if (!row && isNumeric) {
          const { data } = await supabase
            .from('orders')
            .select('*')
            .eq('id', Number(cleanId))
            .maybeSingle();
          if (data) row = data;
        }

        // 6. Try ilike partial match on invoice_no
        if (!row && strippedInv) {
          const { data } = await supabase
            .from('orders')
            .select('*')
            .ilike('invoice_no', `%${strippedInv}%`)
            .limit(1);
          if (data && data.length > 0) row = data[0];
        }

        // 7. Check 'sales' table fallback
        if (!row) {
          try {
            const { data } = await supabase
              .from('sales')
              .select('*')
              .or(`invoice_number.eq.${cleanId},invoice_no.eq.${cleanId},order_number.eq.${cleanId}`)
              .maybeSingle();
            if (data) row = data;
          } catch {}
        }

        // 8. Check 'advance_orders' table fallback
        if (!row) {
          try {
            const { data } = await supabase
              .from('advance_orders')
              .select('*')
              .or(isUuid ? `id.eq.${cleanId},deposit_id.eq.${cleanId}` : `deposit_id.eq.${cleanId}`)
              .maybeSingle();
            if (data) {
              row = {
                ...data,
                invoice_no: data.deposit_id || data.id,
                is_advance: true,
                order_type: 'ADVANCE',
                subtotal: Number(data.subtotal || data.total_amount || 0),
                total: Number(data.total_amount || 0),
                grand_total: Number(data.total_amount || 0),
                deposit_amount: Number(data.deposit_amount || 0),
                amount_paid: Number(data.deposit_amount || 0),
                cash_received: Number(data.deposit_amount || 0),
                balance_due: Math.max(0, Number(data.total_amount || 0) - Number(data.deposit_amount || 0)),
                created_at: data.created_at || new Date().toISOString(),
              };
            }
          } catch {}
        }

        if (row) {
          let items: any[] = [];
          if (Array.isArray(row.items)) {
            items = row.items;
          } else if (typeof row.items === 'string') {
            try { items = JSON.parse(row.items); } catch { items = []; }
          }

          // If items are still empty, try querying order_items or advance_order_items table
          if (items.length === 0 && row.id) {
            try {
              const { data: fetchedItems } = await supabase
                .from('order_items')
                .select('*')
                .eq('order_id', row.id);
              if (fetchedItems && fetchedItems.length > 0) {
                items = fetchedItems;
              } else {
                const { data: advItems } = await supabase
                  .from('advance_order_items')
                  .select('*')
                  .or(`advance_order_id.eq.${row.id},advance_order_id.eq.${cleanId}`);
                if (advItems && advItems.length > 0) {
                  items = advItems;
                }
              }
            } catch {}
          }

          const mappedItems: OrderItemRow[] = items.map((it: any, idx: number) => ({
            id: String(it.id || `${row.id}-${idx}`),
            order_id: row.invoice_no || row.invoice_number || String(row.id),
            product_id: it.product_id ? String(it.product_id) : null,
            snapshot_name: it.name || it.product_name || it.snapshot_name || 'Item',
            snapshot_price: Number(it.price || it.base_price || it.selling_price || it.line_total || it.snapshot_price || 0),
            quantity: Number(it.quantity || it.qty || 1),
            stock_item_id: it.stock_item_id ? String(it.stock_item_id) : null,
            price_tier_id: it.price_tier_id ? String(it.price_tier_id) : null,
            tier_qty_base: it.tier_qty_base != null ? Number(it.tier_qty_base) : null,
            sell_type: it.sell_type === 'LOOSE' || it.sell_type === 'PACKAGED' ? it.sell_type : null,
            unit: it.unit || null,            image_url: typeof it.image_url === 'string' ? it.image_url : null, ...lineTaxFields(it),
          }));

          const discount = Number(row.discount_amount ?? row.discount ?? row.manual_discount_amount ?? 0);
          const total = Number(row.total || row.grand_total || row.total_amount || 0);
          const rawSubtotal = Number(row.subtotal || (mappedItems.reduce((sum, it) => sum + (it.snapshot_price * it.quantity), 0)) || total);
          const isGst = Boolean(
            Number(row.total_gst || row.gst_amount || 0) > 0 ||
            row.is_gst ||
            row.gst_enabled ||
            (row.gst_enabled == null && row.is_gst == null && total > 0 && rawSubtotal > 0 && total > rawSubtotal)
          );
          const gstAmount = Number(
            row.total_gst ||
            row.gst_amount ||
            (isGst && total > rawSubtotal ? total - rawSubtotal : 0)
          );
          const subtotal = rawSubtotal > 0 && (rawSubtotal !== total || gstAmount === 0)
            ? rawSubtotal
            : (gstAmount > 0 ? total - gstAmount : total);
          const gstPercentage = Number(
            row.gst_percentage ||
            row.gst_rate ||
            (gstAmount > 0 && subtotal > 0 ? estimateGstPercent(gstAmount, total, row) : (isGst ? 18 : 0))
          );

          return {
            id: row.invoice_no || row.invoice_number || row.order_number || String(row.id),
            customer_id: String(row.user_id || row.customer_id || row.id),
            customer_name: saleCustomerName(row.customer_name || row.customerName),
            customer_phone: row.phone || row.customer_phone || row.customerPhone || '',
            customer_address: row.address || row.customer_address || row.customerAddress || null,
            source: (row.order_mode || row.source || 'offline').toUpperCase() as 'ONLINE' | 'OFFLINE',
            status: (row.status || 'COMPLETED').toUpperCase() as 'COMPLETED' | 'PENDING',
            is_gst: isGst,
            subtotal,
            discount_type: String(row.manual_discount_type || '').toLowerCase() === 'percent' && metaToOrderFields(row).fields.manualDiscount !== undefined ? 'PERCENT' : 'FIXED',
            discount_value: String(row.manual_discount_type || '').toLowerCase() === 'percent' && metaToOrderFields(row).fields.manualDiscount !== undefined ? Number(row.manual_discount_value || 0) : discount,
            discount_amount: discount,
            gst_percentage: metaToOrderFields(row).gstPercentage || gstPercentage,
            gst_amount: gstAmount,
            delivery_fee: Number(row.delivery_charge || row.delivery_fee || 0),
            grand_total: total,
            total,
            cash_received: Number(row.cash_received ?? row.received_amount ?? (Boolean(row.is_credit) ? 0 : total)),
            amount_paid: row.amount_paid ?? undefined,
            balance_due: row.balance_due ?? undefined,
            due_date: row.credit_due_date || row.due_date || null,
            split_cash: Number(metaToOrderFields(row).fields.split_cash) || 0,
            split_gpay: Number(metaToOrderFields(row).fields.split_gpay) || 0,
            ...metaToOrderFields(row).fields,
            payment_mode: (String(row.payment_mode || row.payment_method || 'CASH').toUpperCase()) as PaymentMode,
            bill_date: row.billing_date || row.created_at || new Date().toISOString(),
            created_at: row.created_at || new Date().toISOString(),
            coupon_code: row.coupon_code || null,
            remarks: row.notes || row.remarks || null,
            reference_number: row.reference_number || null,
            quotation_no: (row.split_details && typeof row.split_details === 'object' && row.split_details.quotation_no) || null,
            is_credit: Boolean(row.is_credit || row.payment_mode === 'CREDIT' || row.payment_method === 'credit' || row.credit_status),
            credit_status: row.credit_status || (row.is_credit || row.payment_mode === 'CREDIT' || row.payment_method === 'credit' ? 'outstanding' : null),
            credit_due_date: row.credit_due_date || null,
            credit_paid_at: row.credit_paid_at || null,
            // An open advance order has an INV number too: this flag is what titles it ADVANCE RECEIPT.
            is_advance: Boolean(row.is_advance || row.order_type === 'ADVANCE'),
            order_type: row.order_type || undefined,
            items: mappedItems,
          };
        }
      } catch (err) {
        console.warn('Supabase getOrderWithRelations failed:', err);
      }
    }

    try {
      const orders = await sql`
        SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address
        FROM orders o
        LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.id = ${cleanId} OR o.id = ${rawId}
      `;
      if (orders.length === 0) return null;

      const items = await sql`SELECT * FROM order_items WHERE order_id = ${cleanId} OR order_id = ${rawId}`;

      return {
        ...(orders[0] as any),
        items: items as OrderItemRow[],
      } as OrderWithRelations;
    } catch {
      return null;
    }
  },

  async deleteOrder(id: string, actor?: string | null): Promise<void> {
    if (!id || typeof id !== 'string' || !id.trim()) {
      throw new Error('Invalid order ID provided for deletion.');
    }
    const cleanId = id.trim();
    if (isSupabaseConfigured) {
      // Resolve the genuine primary key first
      const { data: found, error: findErr } = await supabase
        .from('orders')
        .select('id, invoice_no')
        .or(keyFilter(cleanId));
      if (findErr) {
        console.error('deleteOrder lookup failed:', findErr);
        throw new Error(findErr.message);
      }
      const ids = (found || []).map((r: any) => r.id).filter(Boolean);
      // Cancelling a bill puts back the stock it took (once) and reverses its loose tracking rows.
      for (const r of found || []) {
        if (!r.invoice_no) continue;
        const { error: voidErr } = await supabase.rpc('rnr_void_sale', {
          p_invoice: r.invoice_no,
          p_actor: actor || null,
          p_reason: 'Bill deleted',
        });
        if (voidErr && !isMissingPricingSchema(voidErr)) {
          throw new Error(`The bill was not deleted: its stock could not be put back (${friendlyStockError(voidErr)}).`);
        }
      }
      if (ids.length > 0) {
        // Cascade manually in case FKs lack ON DELETE CASCADE
        for (const table of ['order_items', 'order_payments', 'payments']) {
          const col = 'order_id';
          const vals = ids;
          if (vals.length === 0) continue;
          const { error: childErr } = await supabase.from(table).delete().in(col, vals);
          if (childErr && !/does not exist|schema cache/i.test(childErr.message)) {
            console.warn(`deleteOrder child cleanup (${table}):`, childErr.message);
          }
        }
        const { data: deleted, error: delErr } = await supabase
          .from('orders')
          .delete()
          .in('id', ids)
          .select('id');
        if (delErr) {
          console.error('deleteOrder failed:', delErr);
          throw new Error(delErr.message);
        }
        if (!deleted || deleted.length === 0) {
          throw new Error('Delete was blocked (check Supabase RLS DELETE policy on orders).');
        }
      } else {
        // Fallback: try deleting by invoice_no or id directly via keyFilter
        const { error: fallbackErr } = await supabase
          .from('orders')
          .delete()
          .or(keyFilter(cleanId));
        if (fallbackErr) {
          console.error('deleteOrder fallback delete failed:', fallbackErr);
          throw new Error(fallbackErr.message);
        }
      }
      // Remove matching advance_orders record too
      const advFilter = isUuid(cleanId) ? `id.eq.${cleanId},deposit_id.eq.${cleanId}` : `deposit_id.eq.${cleanId}`;
      await supabase.from('advance_orders').delete().or(advFilter);
      return;
    }

    try {
      await sql`DELETE FROM orders WHERE id = ${id}`;
    } catch {
      // ignore
    }
  },

  async submitOrder(payload: {
    orderId: string;
    customerName: string;
    customerPhone: string;
    customerAddress?: string | null;
    source: 'ONLINE' | 'OFFLINE';
    isGst: boolean;
    billDate: string;
    items: CartItem[];
    discountType: 'PERCENT' | 'FIXED';
    discountValue: number;
    discountAmount: number;
    gstPercentage: number;
    gstAmount: number;
    deliveryFee: number;
    grandTotal: number;
    cashReceived: number;
    splitCash?: number;
    splitGpay?: number;
    paymentMode: PaymentMode;
    couponCode?: string | null;
    manualDiscountAmount?: number;
    couponDiscountAmount?: number;
    taxMode?: 'exclusive' | 'inclusive';
    advancePaidEarlier?: number;
    advanceMode?: string;
    advanceCash?: number;
    advanceGpay?: number;
    settlePayment?: { mode: 'CASH' | 'GPAY' | 'SPLIT'; cash: number; gpay: number; amount: number; at?: string };
    upiVia?: string | null;
    remarks?: string | null;
    referenceNumber?: string | null;
    creditDueDate?: string | null;
    actor?: string | null;
    /** Converting a quotation: the bill, its stock and the quotation status change in one transaction. */
    quotationId?: string | null;
    /** RETAIL / WHOLESALE price list used for the bill. */
    saleType?: SaleType | null;
    customerGstin?: string | null;
    /** Retry key of this bill attempt (the database numbers the invoice; the same key never saves twice). */
    clientRef?: string | null;
    /** Receiving the balance of this advance order: its open bill becomes the final one, same number. */
    settleAdvanceNo?: string | null;
    /** Login role that first made this order (an advance keeps the role that booked it). */
    createdBy?: string | null;
  }): Promise<{ orderId: string; id?: string; invoiceNo?: string; duplicate?: boolean; alreadyConverted?: boolean; quotationNo?: string; couponRecorded?: boolean }> {
    // 'AUTO' = the database gives the next INV-<year>-00001 number when the bill is saved.
    // An older database (2026-12-20 update not run yet) cannot, so a random number is used as before.
    let autoNumber = payload.orderId === 'AUTO';
    if (autoNumber && !(await supportsInvoiceSequence())) {
      autoNumber = false;
      payload = { ...payload, orderId: legacyInvoiceNo() };
    }
    const formattedInvoiceNo = autoNumber ? 'AUTO' : payload.orderId.startsWith('INV') ? payload.orderId : `INV-${payload.orderId}`;
    const lineTax = hasLineTax(payload.items as any[]);
    const saleType = normalizeSaleType(payload.saleType);
    const gstin = (payload.customerGstin || '').replace(/\s/g, '').toUpperCase() || null;
    const isCredit = payload.paymentMode === 'CREDIT';
    const isGst = Boolean(payload.isGst || (payload.gstAmount && payload.gstAmount > 0));
    const itemsSubtotal = payload.items.reduce((sum, it) => sum + (it.price * it.qty), 0);
    const baseSubtotal = itemsSubtotal > 0 ? itemsSubtotal : (payload.grandTotal - (isGst ? payload.gstAmount : 0) - payload.deliveryFee + payload.discountAmount);

    const saleLines = await resolveLegacyStockLines(payload.items);
    const structuredItems = saleLines.map((it) => ({
      product_id: it.product_id || null,
      stock_item_id: it.stock_item_id || null,
      sell_type: it.sell_type || null,
      name: it.name,
      quantity: it.qty,
      unit: it.unit || 'piece',
      base_price: it.price,
      line_total: round2(it.price * it.qty),
      sku: it.sku || null,
      price_tier_id: it.price_tier_id || null,
      tier_qty_base: it.tier_qty_base ?? null,
      // Kept in orders.items (jsonb) only, so invoices can show the variant photo. No new column.
      image_url: typeof it.image_url === 'string' && /^https?:\/\//.test(it.image_url) ? it.image_url : null,
      // Item-level GST (checked again and worked out by the database).
      ...(lineTax
        ? {
            gst_rate: Number(it.gst_rate) || 0,
            tax_mode: normalizeTaxMode(it.tax_mode),
            hsn_code: it.hsn_code || null,
            price_type: normalizeSaleType(it.price_type || saleType),
          }
        : {}),
    }));

    if (isSupabaseConfigured) {
      try {
        let createdAtIso = new Date().toISOString();
        if (payload.billDate) {
          try {
            const d = new Date(payload.billDate.includes('T') ? payload.billDate : `${payload.billDate}T12:00:00Z`);
            if (!isNaN(d.getTime())) {
              createdAtIso = d.toISOString();
            }
          } catch {
            createdAtIso = new Date().toISOString();
          }
        }

        const orderRow: Record<string, any> = {
          invoice_no: formattedInvoiceNo,
          customer_name: realCustomerName(payload.customerName),
          phone: payload.customerPhone.trim() || '',
          address: payload.customerAddress?.trim() || '',
          order_mode: (payload.source || 'OFFLINE').toLowerCase(),
          order_type: 'pos_sale',
          status: isCredit ? 'PENDING' : 'COMPLETED',
          subtotal: baseSubtotal,
          total: payload.grandTotal,
          discount_amount: payload.discountAmount,
          manual_discount_amount: Number(payload.manualDiscountAmount) || 0,
          manual_discount_type: payload.discountType === 'PERCENT' ? 'percent' : 'flat',
          manual_discount_value: payload.discountValue || 0,
          gst_enabled: isGst,
          total_gst: isGst ? payload.gstAmount : 0,
          gst_amount: isGst ? payload.gstAmount : 0,
          delivery_charge: payload.deliveryFee,
          payment_mode: payload.paymentMode,
          payment_method: isCredit ? 'CREDIT' : payload.paymentMode,
          cash_received: Number(payload.cashReceived) || 0,
          amount_paid: isCredit ? (Number(payload.cashReceived) || 0) : payload.grandTotal,
          balance_due: isCredit ? Math.max(0, payload.grandTotal - (Number(payload.cashReceived) || 0)) : 0,
          due_date: isCredit ? (payload.creditDueDate || null) : null,
          credit_due_date: isCredit ? (payload.creditDueDate || null) : null,
          split_details: buildSplitDetails({
            cash: payload.paymentMode === 'SPLIT' ? Number(payload.splitCash) || 0 : undefined,
            gpay: payload.paymentMode === 'SPLIT' ? Number(payload.splitGpay) || 0 : undefined,
            gstPercentage: isGst ? Number(payload.gstPercentage) || 0 : 0,
            manualDiscount: payload.manualDiscountAmount !== undefined ? Number(payload.manualDiscountAmount) || 0 : Number(payload.discountAmount) || 0,
            couponDiscount: Number(payload.couponDiscountAmount) || 0,
            taxMode: payload.taxMode,
            advancePaid: payload.advancePaidEarlier,
            advanceMode: payload.advanceMode,
            advanceCash: payload.advanceCash,
            advanceGpay: payload.advanceGpay,
            settle: payload.settlePayment,
            upiVia: payload.paymentMode === 'GPAY' || (payload.paymentMode === 'SPLIT' && Number(payload.splitGpay) > 0)
              ? payload.upiVia || undefined
              : undefined,
            saleType,
            gstin,
            createdBy: payload.createdBy,
          }),
          coupon_code: payload.couponCode || null,
          items: structuredItems,
          sale_type: saleType,
          customer_gstin: gstin,
          client_ref: payload.clientRef || null,
          // Read by rnr_record_sale only (not a column): every line has its own GST, check the totals.
          ...(lineTax ? { tax_version: '2' } : {}),
          notes: payload.remarks || null,
          reference_number: payload.referenceNumber || null,
          is_credit: isCredit,
          credit_status: isCredit ? 'outstanding' : null,
          created_at: createdAtIso,
        };

        if (payload.settleAdvanceNo) {
          // Number, record id and coupon stay as saved with the advance order; stock is taken now, once.
          const { data: done, error: doneErr } = await supabase.rpc('rnr_settle_advance', {
            p_invoice: payload.settleAdvanceNo,
            p_order: orderRow,
            p_items: structuredItems,
            p_actor: payload.actor || null,
          });
          if (doneErr || !done) {
            throw new SaleError(isMissingFunction(doneErr) ? ONE_NUMBER_MIGRATION_HINT : friendlyStockError(doneErr || 'The balance could not be saved.'));
          }
          const saved = (done as any).order || {};
          return {
            orderId: saved.invoice_no,
            id: saved.id,
            invoiceNo: saved.invoice_no,
            duplicate: Boolean((done as any).duplicate),
            couponRecorded: true,
          };
        }

        if (payload.quotationId) {
          // Quotation -> invoice: rnr_convert_quotation locks the quotation, refuses a second
          // conversion, saves the bill through rnr_record_sale (stock checked and taken once) and
          // marks the quotation CONVERTED, all in one transaction. No fallback path: never partial.
          const { data: conv, error: convErr } = await supabase.rpc('rnr_convert_quotation', {
            p_quotation_id: payload.quotationId,
            p_order: orderRow,
            p_items: structuredItems,
            p_actor: payload.actor || null,
          });
          if (convErr || !conv) throw new SaleError(friendlyQuotationError(convErr || 'The quotation could not be converted.'));
          const saved = (conv as any).order || {};
          return {
            orderId: saved.invoice_no || formattedInvoiceNo,
            id: saved.id,
            invoiceNo: saved.invoice_no || formattedInvoiceNo,
            duplicate: Boolean((conv as any).duplicate),
            alreadyConverted: Boolean((conv as any).already_converted),
            quotationNo: (conv as any).quotation?.quotation_no || undefined,
            // The updated conversion function counts the coupon itself (once, in the same transaction).
            couponRecorded: 'coupon' in (conv as any),
          };
        }

        // Bill + lines + stock in ONE database transaction: retry-safe by invoice number,
        // row-locked so two counters can never oversell, and nothing is deducted if any part fails.
        // With a coupon: bill + stock + coupon use (checked again, counted once) in the same transaction.
        let sale: any = null;
        let saleErr: any = null;
        let couponRecorded = false;
        if (orderRow.coupon_code) {
          const r = await supabase.rpc('rnr_record_sale_with_coupon', {
            p_order: orderRow,
            p_items: structuredItems,
            p_actor: payload.actor || null,
          });
          sale = r.data;
          saleErr = r.error;
          couponRecorded = !saleErr && Boolean(sale);
          if (saleErr && (saleErr.code === 'PGRST202' || /could not find the function/i.test(String(saleErr.message || '')))) {
            sale = null; // database not updated yet: the plain sale below, coupon counted afterwards
            saleErr = null;
          }
        }
        if (!sale && !saleErr) {
          const r = await supabase.rpc('rnr_record_sale', {
            p_order: orderRow,
            p_items: structuredItems,
            p_actor: payload.actor || null,
          });
          sale = r.data;
          saleErr = r.error;
        }
        if (!saleErr && sale) {
          const saved = (sale as any).order || {};
          return {
            orderId: saved.invoice_no || formattedInvoiceNo,
            id: saved.id,
            invoiceNo: saved.invoice_no || formattedInvoiceNo,
            duplicate: Boolean((sale as any).duplicate),
            couponRecorded,
          };
        }
        if (saleErr && /COUPON_INVALID/.test(String(saleErr.message || ''))) {
          throw new SaleError(String(saleErr.message).replace(/^.*COUPON_INVALID:\s*/, 'Coupon not applied: '));
        }
        if (saleErr && !isMissingInventorySchema(saleErr)) {
          throw new SaleError(friendlyStockError(saleErr));
        }
        if (structuredItems.some((i) => i.stock_item_id)) {
          throw new SaleError(INVENTORY_MIGRATION_HINT);
        }
        // Older database without the inventory update and no stocked lines: original path below.
        for (const k of ['sale_type', 'customer_gstin', 'client_ref', 'tax_version']) delete orderRow[k];

        let { data, error } = await supabase
          .from('orders')
          .insert(orderRow)
          .select()
          .single();

        if (error && (error.code === 'PGRST204' || /amount_paid|balance_due|is_advance/i.test(error.message))) {
          const { amount_paid, balance_due, is_advance, ...safeRow } = orderRow;
          const retry = await supabase
            .from('orders')
            .insert(safeRow)
            .select()
            .single();
          data = retry.data;
          error = retry.error;
        }

        if (error) {
          console.error('Supabase submitOrder insert error:', error.message, error.details);
          throw new Error(error.message);
        }

        if (isCredit && data) {
          if (data.total == null || data.balance_due == null) {
            console.error('Integrity check failed for credit order insert:', data);
            throw new Error('Credit order failed integrity validation on returned database row');
          }
        }

        if (!error && data) {
          // Record order items in order_items table
          try {
            await Promise.all(
              structuredItems.map((item) =>
                supabase.from('order_items').insert({
                  order_id: data.id,
                  product_name: item.name,
                  name: item.name,
                  quantity: item.quantity,
                  unit: item.unit || 'piece',
                  base_price: item.base_price,
                  line_total: item.line_total,
                })
              )
            );
          } catch {
            // non-fatal
          }

          // Atomically decrement stock if product_id exists
          for (const item of payload.items) {
            if (item.product_id) {
              try {
                const { data: prod } = await supabase.from('products').select('*').eq('id', item.product_id).single();
                if (prod) {
                  let newQty = Math.max(0, Number(prod.stock_quantity || 0) - item.qty);
                  const update: Record<string, any> = {};
                  // A variant is billed as "Product (Variant)": take the units off that variant.
                  const variants = parseVariants(prod.variants);
                  const soldVariant = variants.find(
                    (v) => (item.name || '').trim().toLowerCase() === `${prod.name} (${v.name})`.toLowerCase(),
                  );
                  const variantBefore = soldVariant ? soldVariant.stock : 0;
                  if (soldVariant) {
                    soldVariant.stock = Math.max(0, soldVariant.stock - item.qty);
                    newQty = variants.reduce((sum, v) => sum + v.stock, 0);
                    update.variants = variants;
                  }
                  update.stock_quantity = newQty;
                  update.stock = newQty;
                  await supabase.from('products').update(update).eq('id', item.product_id);
                  // Variant sales are logged with that variant's own counts.
                  await logStockMovement({
                    productId: String(item.product_id),
                    type: 'SALE',
                    variantName: soldVariant?.name ?? null,
                    before: soldVariant ? variantBefore : Number(prod.stock_quantity || 0),
                    after: soldVariant ? soldVariant.stock : newQty,
                    reference: formattedInvoiceNo,
                  });
                }
              } catch {
                // non-fatal
              }
            }
          }

          return {
            orderId: data.invoice_no || formattedInvoiceNo,
            id: data.id,
            invoiceNo: data.invoice_no || formattedInvoiceNo,
          };
        }
      } catch (err) {
        if (err instanceof SaleError) throw err;
        console.warn('Supabase submitOrder failed, trying SQL fallback:', err);
      }
    }

    if (payload.quotationId) throw new SaleError('Database not connected: the quotation was not converted.');
    if (payload.settleAdvanceNo) throw new SaleError('Database not connected: the balance was not saved.');

    // Local SQL Fallback
    try {
      const customer = await this.upsertCustomer(
        payload.customerName,
        payload.customerPhone,
        payload.customerAddress,
      );

      await sql`
        INSERT INTO orders (
          id, customer_id, source, status, is_gst, subtotal, discount_type, discount_value,
          discount_amount, gst_percentage, gst_amount, delivery_fee, grand_total,
          cash_received, split_cash, split_gpay, payment_mode, bill_date, created_at,
          is_credit, credit_status, credit_due_date
        ) VALUES (
          ${payload.orderId}, ${customer.id}, ${payload.source}, ${isCredit ? 'PENDING' : 'COMPLETED'}, ${payload.isGst},
          ${baseSubtotal},
          ${payload.discountType}, ${payload.discountValue}, ${payload.discountAmount},
          ${payload.gstPercentage}, ${payload.gstAmount}, ${payload.deliveryFee},
          ${payload.grandTotal}, ${payload.cashReceived},
          ${payload.splitCash ?? 0}, ${payload.splitGpay ?? 0},
          ${payload.paymentMode}, ${payload.billDate}, now(),
          ${isCredit}, ${isCredit ? 'outstanding' : null}, ${isCredit ? (payload.creditDueDate || null) : null}
        )
      `;

      await Promise.all(
        payload.items.map((oi) =>
          sql`
            INSERT INTO order_items (
              id, order_id, product_id, snapshot_name, snapshot_price, quantity
            ) VALUES (
              ${uid()}, ${payload.orderId}, ${oi.product_id},
              ${oi.name}, ${oi.price}, ${oi.qty}
            )
          `
        ),
      );
    } catch {
      // ignore
    }

    return { orderId: payload.orderId };
  },

  // â”€â”€ EXPENSES â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  async listExpenses(): Promise<Expense[]> {
    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('expenses')
          .select('*, expense_categories(name)')
          .order('expense_date', { ascending: false });

        if (!error && data && data.length > 0) {
          return data.map((e: any) => ({
            id: String(e.id),
            title: e.description || e.expense_categories?.name || 'Expense',
            category: e.expense_categories?.name || 'General',
            amount: Number(e.amount || 0),
            payment_mode: 'CASH',
            notes: e.description || null,
            expense_date: e.expense_date ? String(e.expense_date).split('T')[0] : todayIST(),
            created_at: e.created_at || new Date().toISOString(),
          }));
        }
      } catch (err) {
        console.warn('Supabase listExpenses failed:', err);
      }
    }

    try {
      const rows = await sql`
        SELECT * FROM expenses
        ORDER BY expense_date DESC, created_at DESC
      `;
      return rows as Expense[];
    } catch {
      return [];
    }
  },

  async addExpense(input: {
    id?: string;
    title: string;
    category: string;
    amount: number;
    payment_mode: string;
    notes: string | null;
    expense_date: string;
  }): Promise<Expense> {
    const id = input.id || uid();
    if (isSupabaseConfigured) {
      try {
        // Find or create category
        let categoryId = 1;
        const categoryName = input.category.trim() || 'General';
        const { data: catData } = await supabase
          .from('expense_categories')
          .select('id')
          .ilike('name', categoryName)
          .maybeSingle();

        if (catData) {
          categoryId = catData.id;
        } else {
          const { data: newCat, error: newCatErr } = await supabase
            .from('expense_categories')
            .insert({ name: categoryName })
            .select('id')
            .maybeSingle();
          if (newCat) categoryId = newCat.id;
        }

        const { data, error } = await supabase
          .from('expenses')
          .insert({
            id,
            category_id: categoryId,
            amount: input.amount,
            description: input.notes ? `${input.title} - ${input.notes}` : input.title,
            expense_date: input.expense_date,
          })
          .select('*, expense_categories(name)')
          .maybeSingle();

        if (!error && data) {
          return {
            id: String(data.id),
            title: input.title,
            category: data.expense_categories?.name || categoryName,
            amount: Number(data.amount),
            payment_mode: input.payment_mode || 'CASH',
            notes: input.notes,
            expense_date: input.expense_date,
            created_at: data.created_at || new Date().toISOString(),
          };
        }

        if (error) {
          // Handle 23505 unique constraint violation gracefully (idempotency conflict)
          if (error.code === '23505') {
            const { data: existing } = await supabase
              .from('expenses')
              .select('*, expense_categories(name)')
              .eq('id', id)
              .maybeSingle();
            if (existing) {
              return {
                id: String(existing.id),
                title: input.title,
                category: existing.expense_categories?.name || categoryName,
                amount: Number(existing.amount),
                payment_mode: input.payment_mode || 'CASH',
                notes: input.notes,
                expense_date: existing.expense_date ? String(existing.expense_date).split('T')[0] : input.expense_date,
                created_at: existing.created_at || new Date().toISOString(),
              };
            }
          }
          throw error;
        }
      } catch (err) {
        console.warn('Supabase addExpense failed:', err);
      }
    }

    try {
      const rows = await sql`
        INSERT INTO expenses (id, title, category, amount, payment_mode, notes, expense_date)
        VALUES (
          ${id}, ${input.title}, ${input.category}, ${input.amount},
          ${input.payment_mode}, ${input.notes}, ${input.expense_date}
        )
        RETURNING *
      `;
      return rows[0] as Expense;
    } catch {
      return {
        id,
        title: input.title,
        category: input.category,
        amount: input.amount,
        payment_mode: input.payment_mode,
        notes: input.notes,
        expense_date: input.expense_date,
        created_at: new Date().toISOString(),
      };
    }
  },

  async updateExpense(id: string, patch: Partial<Expense>): Promise<Expense | null> {
    if (isSupabaseConfigured) {
      try {
        const payload: Record<string, any> = {
          updated_at: new Date().toISOString(),
        };
        if (patch.amount !== undefined) payload.amount = Number(patch.amount);
        if (patch.expense_date !== undefined) payload.expense_date = patch.expense_date;
        if (patch.title !== undefined || patch.notes !== undefined) {
          payload.description = patch.notes ? `${patch.title || ''} - ${patch.notes}`.trim() : (patch.title || '').trim();
        }

        if (patch.category !== undefined && patch.category.trim()) {
          const categoryName = patch.category.trim();
          const { data: catData } = await supabase
            .from('expense_categories')
            .select('id')
            .ilike('name', categoryName)
            .maybeSingle();

          if (catData) {
            payload.category_id = catData.id;
          } else {
            const { data: newCat } = await supabase
              .from('expense_categories')
              .insert({ name: categoryName })
              .select('id')
              .maybeSingle();
            if (newCat) payload.category_id = newCat.id;
          }
        }

        const { data, error } = await supabase
          .from('expenses')
          .update(payload)
          .eq('id', id)
          .select('*, expense_categories(name)')
          .maybeSingle();

        if (error) {
          throw new Error(error.message ?? 'Update failed');
        }

        if (data) {
          return {
            id: String(data.id),
            title: patch.title !== undefined ? patch.title : (data.description || data.expense_categories?.name || 'Expense'),
            category: data.expense_categories?.name || patch.category || 'General',
            amount: Number(data.amount || 0),
            payment_mode: patch.payment_mode || 'CASH',
            notes: patch.notes !== undefined ? patch.notes : (data.description || null),
            expense_date: data.expense_date ? String(data.expense_date).split('T')[0] : (patch.expense_date || todayIST()),
            created_at: data.created_at || new Date().toISOString(),
          };
        }
      } catch (err: any) {
        console.warn('Supabase updateExpense failed:', err);
        throw err;
      }
    }

    try {
      if (patch.title !== undefined) await sql`UPDATE expenses SET title = ${patch.title} WHERE id = ${id}`;
      if (patch.category !== undefined) await sql`UPDATE expenses SET category = ${patch.category} WHERE id = ${id}`;
      if (patch.amount !== undefined) await sql`UPDATE expenses SET amount = ${patch.amount} WHERE id = ${id}`;
      if (patch.payment_mode !== undefined) await sql`UPDATE expenses SET payment_mode = ${patch.payment_mode} WHERE id = ${id}`;
      if (patch.notes !== undefined) await sql`UPDATE expenses SET notes = ${patch.notes} WHERE id = ${id}`;
      if (patch.expense_date !== undefined) await sql`UPDATE expenses SET expense_date = ${patch.expense_date} WHERE id = ${id}`;

      const rows = await sql`SELECT * FROM expenses WHERE id = ${id}`;
      return rows.length > 0 ? (rows[0] as Expense) : null;
    } catch {
      return null;
    }
  },

  async deleteExpense(id: string): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('expenses')
          .delete()
          .eq('id', id)
          .select('id');

        if (error) throw new Error(error.message);
        if (!data || data.length === 0) {
          throw new Error('Delete affected 0 rows');
        }
        return;
      } catch (err: any) {
        console.warn('Supabase deleteExpense failed:', err);
        throw err;
      }
    }

    try {
      await sql`DELETE FROM expenses WHERE id = ${id}`;
    } catch {
      // ignore
    }
  },

  // â”€â”€ ADVANCE ORDERS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  async listAdvanceOrders(): Promise<AdvanceOrderWithRelations[]> {


    if (isSupabaseConfigured) {
      const results: AdvanceOrderWithRelations[] = [];
      const seenIds = new Set<string>();

      // 1. Fetch matching orders to enrich advance_orders breakdown
      const ordMap = new Map<string, any>();
      let ordDataList: any[] = [];
      try {
        const { data: ordData } = await supabase
          .from('orders')
          .select('*')
          .or('order_type.eq.ADVANCE,order_type.eq.advance,invoice_no.ilike.DEP-%')
          .order('created_at', { ascending: false });
        if (ordData && ordData.length > 0) {
          ordDataList = ordData;
          for (const o of ordData) {
            if (o.invoice_no) ordMap.set(o.invoice_no, o);
            if (o.id) ordMap.set(String(o.id), o);
            if (o.reference_number) ordMap.set(o.reference_number, o);
          }
        }
      } catch (err) {
        console.warn('Supabase orders fetch error in listAdvanceOrders:', err);
      }

      // 2. Read from dedicated advance_orders table
      try {
        const { data, error } = await supabase
          .from('advance_orders')
          .select('*')
          .order('created_at', { ascending: false });

        if (!error && data && data.length > 0) {
          // A settled advance order is a normal final bill under the same number: read those bills too.
          const settledNos = data
            .map((a: any) => String(a.deposit_id || ''))
            .filter((no: string) => no && !isDepositNo(no) && !ordMap.has(no));
          for (let i = 0; i < settledNos.length; i += 200) {
            const { data: bills } = await supabase.from('orders').select('*').in('invoice_no', settledNos.slice(i, i + 200));
            for (const b of bills || []) ordMap.set(b.invoice_no, b);
          }
          // An older advance (DEP reference) got its invoice number when it was settled: the final bill names it.
          const finalNos = new Map<string, string>();
          const settledDeps = data
            .filter((a: any) => isDepositNo(String(a.deposit_id || '')) && String(a.status || '').toLowerCase() === 'completed')
            .map((a: any) => String(a.deposit_id));
          for (let i = 0; i < settledDeps.length; i += 200) {
            const { data: bills } = await supabase
              .from('orders')
              .select('invoice_no, reference_number')
              .in('reference_number', settledDeps.slice(i, i + 200));
            for (const b of bills || []) finalNos.set(String(b.reference_number), String(b.invoice_no));
          }
          for (const a of data) {
            const advId = a.deposit_id || a.depositId || String(a.id);
            // Track both the logical ID and raw row ID for dedup below
            seenIds.add(advId);
            if (a.deposit_id) seenIds.add(String(a.id));

            const matchedOrd = ordMap.get(advId) || ordMap.get(String(a.id)) || (a.deposit_id ? ordMap.get(a.deposit_id) : null);

            let parsedItems: any[] = [];
            if (Array.isArray(a.products) && a.products.length > 0) {
              parsedItems = a.products;
            } else if (typeof a.products === 'string' && a.products.trim()) {
              try { parsedItems = JSON.parse(a.products); } catch {}
            } else if (matchedOrd && Array.isArray(matchedOrd.items) && matchedOrd.items.length > 0) {
              parsedItems = matchedOrd.items;
            }

            const items: AdvanceOrderItemRow[] = parsedItems.length > 0
              ? parsedItems.map((it: any, idx: number) => ({
                  id: String(it.id || `${a.id}-item-${idx}`),
                  advance_order_id: advId,
                  product_id: it.product_id ? String(it.product_id) : null,
                  snapshot_name: it.name || it.product_name || it.snapshot_name || 'Item',
                  snapshot_desc: it.desc || it.snapshot_desc || null,
                  snapshot_price: Number(it.price || it.snapshot_price || 0),
                  quantity: Number(it.qty || it.quantity || 1),
                  stock_item_id: it.stock_item_id ? String(it.stock_item_id) : null,
                  price_tier_id: it.price_tier_id ? String(it.price_tier_id) : null,
                  tier_qty_base: it.tier_qty_base != null ? Number(it.tier_qty_base) : null,
                  sell_type: it.sell_type === 'LOOSE' || it.sell_type === 'PACKAGED' ? it.sell_type : null,
                  unit: it.unit || null,
                  image_url: typeof it.image_url === 'string' ? it.image_url : null, ...lineTaxFields(it),
                }))
              : [
                  {
                    id: `${a.id}-item`,
                    advance_order_id: advId,
                    product_id: a.product_id ? String(a.product_id) : null,
                    snapshot_name: a.product_name || 'Item',
                    snapshot_desc: a.description || null,
                    snapshot_price: Number(a.total_amount || 0),
                    quantity: 1,
                  },
                ];

            const totalAmt = Number(matchedOrd?.total || matchedOrd?.grand_total || a.total_amount || 0);
            const depAmt = Number(matchedOrd?.amount_paid || matchedOrd?.cash_received || a.deposit_amount || 0);
            const rawSubtotal = Number(matchedOrd?.subtotal || (items.reduce((sum, it) => sum + (it.snapshot_price * it.quantity), 0)) || totalAmt);
            const isGst = Boolean(
              matchedOrd?.gst_enabled ||
              matchedOrd?.is_gst ||
              Number(matchedOrd?.total_gst || matchedOrd?.gst_amount || 0) > 0 ||
              (matchedOrd?.gst_enabled == null && matchedOrd?.is_gst == null && totalAmt > 0 && rawSubtotal > 0 && totalAmt > rawSubtotal)
            );
            const gstAmount = Number(
              matchedOrd?.total_gst ||
              matchedOrd?.gst_amount ||
              (isGst && totalAmt > rawSubtotal ? totalAmt - rawSubtotal : 0)
            );
            const subtotal = rawSubtotal > 0 && (rawSubtotal !== totalAmt || gstAmount === 0)
              ? rawSubtotal
              : (gstAmount > 0 ? totalAmt - gstAmount : totalAmt);
            const gstPercentage = Number(
              metaToOrderFields(matchedOrd).gstPercentage ||
              matchedOrd?.gst_percentage ||
              matchedOrd?.gst_rate ||
              (gstAmount > 0 && subtotal > 0 ? estimateGstPercent(gstAmount, totalAmt, matchedOrd) : (isGst ? 18 : 0))
            );
            const discountAmount = Number(matchedOrd?.discount_amount ?? matchedOrd?.manual_discount_amount ?? 0);
            const discountValue = Number(matchedOrd?.manual_discount_value || matchedOrd?.discount_value || 0);
            const discountType = matchedOrd?.manual_discount_type === 'percent' ? 'PERCENT' : 'FIXED';
            const deliveryFee = Number(matchedOrd?.delivery_charge || matchedOrd?.delivery_fee || 0);
            const balDue = Number(matchedOrd?.balance_due ?? Math.max(0, totalAmt - depAmt));
            // On a settled advance the bill holds the overall payment; the deposit's own mode is in its details.
            const meta = metaToOrderFields(matchedOrd).fields;
            const settledHere = Boolean(matchedOrd) && !isDepositNo(advId) && matchedOrd.order_type !== 'ADVANCE';
            const depositMode = String((settledHere && meta.advance_mode) || matchedOrd?.payment_mode || 'CASH').toUpperCase();

            results.push({
              id: advId,
              customer_id: String(a.id),
              customer_name: saleCustomerName(a.customer_name || matchedOrd?.customer_name),
              customer_phone: a.phone || a.customer_phone || matchedOrd?.phone || '',
              customer_address: a.address || a.customer_address || matchedOrd?.address || null,
              status: (a.status === 'completed' || matchedOrd?.status === 'COMPLETED') ? 'COMPLETED' : mapStatus(a.status),
              subtotal,
              total_amount: totalAmt,
              total: totalAmt,
              grand_total: totalAmt,
              deposit_amount: depAmt,
              deposit_payment_mode: depositMode as PaymentMode,
              ...({ payment_mode: depositMode } as Record<string, any>),
              delivery_date: a.expected_delivery_date || a.delivery_date || matchedOrd?.delivery_date || null,
              notes: a.remarks || a.notes || a.description || matchedOrd?.notes || null,
              finalized_order_id: finalNos.get(advId) || matchedOrd?.reference_number || a.invoice_number || a.completed_order_id || null,
              finalized_at: a.completed_at || matchedOrd?.created_at || null,
              cancelled_at: null,
              created_at: a.created_at || new Date().toISOString(),
              is_gst: isGst,
              gst_percentage: gstPercentage,
              gst_amount: gstAmount,
              discount_amount: discountAmount,
              discount_type: discountType,
              discount_value: discountValue,
              delivery_fee: deliveryFee,
              amount_paid: depAmt,
              balance_due: balDue,
              ...meta,
              ...({
                is_advance: true,
                coupon_code: matchedOrd?.coupon_code || null,
                credit_paid_at: matchedOrd?.credit_paid_at || a.completed_at || null,
                ...(settledHere ? { split_cash: meta.advance_cash, split_gpay: meta.advance_gpay } : {}),
              } as Record<string, any>),
              items,
            });
          }
        }
      } catch (err) {
        console.warn('Supabase advance_orders query failed:', err);
      }

      // 3. Add any orders from orders table not yet seen
      for (const o of ordDataList) {
        const advId = o.invoice_no || String(o.id);
        if (seenIds.has(advId) || seenIds.has(String(o.id))) continue;
        seenIds.add(advId);

        let orderItems: any[] = [];
        if (Array.isArray(o.items)) orderItems = o.items;
        else if (typeof o.items === 'string') {
          try { orderItems = JSON.parse(o.items); } catch {}
        }

        const items: AdvanceOrderItemRow[] = orderItems.map((it: any, idx: number) => ({
          id: String(it.id || `${o.id}-item-${idx}`),
          advance_order_id: advId,
          product_id: it.product_id ? String(it.product_id) : null,
          snapshot_name: it.name || it.product_name || 'Item',
          snapshot_desc: it.desc || null,
          snapshot_price: Number(it.price || it.base_price || 0),
          quantity: Number(it.quantity || it.qty || 1),
          stock_item_id: it.stock_item_id ? String(it.stock_item_id) : null,
          price_tier_id: it.price_tier_id ? String(it.price_tier_id) : null,
          tier_qty_base: it.tier_qty_base != null ? Number(it.tier_qty_base) : null,
          sell_type: it.sell_type === 'LOOSE' || it.sell_type === 'PACKAGED' ? it.sell_type : null,
          unit: it.unit || null,
          image_url: typeof it.image_url === 'string' ? it.image_url : null, ...lineTaxFields(it),
        }));

        const totalAmt = Number(o.total || o.grand_total || o.total_amount || 0);
        const depAmt = Number(o.amount_paid || o.cash_received || o.deposit_amount || 0);
        const rawSubtotal = Number(o.subtotal || (items.reduce((sum, it) => sum + (it.snapshot_price * it.quantity), 0)) || totalAmt);
        const isGst = Boolean(
          o.gst_enabled ||
          o.is_gst ||
          Number(o.total_gst || o.gst_amount || 0) > 0 ||
          (o.gst_enabled == null && o.is_gst == null && totalAmt > 0 && rawSubtotal > 0 && totalAmt > rawSubtotal)
        );
        const gstAmount = Number(
          o.total_gst ||
          o.gst_amount ||
          (isGst && totalAmt > rawSubtotal ? totalAmt - rawSubtotal : 0)
        );
        const subtotal = rawSubtotal > 0 && (rawSubtotal !== totalAmt || gstAmount === 0)
          ? rawSubtotal
          : (gstAmount > 0 ? totalAmt - gstAmount : totalAmt);
        const gstPercentage = Number(
          metaToOrderFields(o).gstPercentage ||
          o.gst_percentage ||
          o.gst_rate ||
          (gstAmount > 0 && subtotal > 0 ? estimateGstPercent(gstAmount, totalAmt, o) : (isGst ? 18 : 0))
        );
        const discountAmount = Number(o.discount_amount ?? o.manual_discount_amount ?? 0);
        const discountValue = Number(o.manual_discount_value || o.discount_value || 0);
        const discountType = o.manual_discount_type === 'percent' ? 'PERCENT' : 'FIXED';
        const deliveryFee = Number(o.delivery_charge || o.delivery_fee || 0);

        results.push({
          id: advId,
          customer_id: String(o.user_id || o.id),
          customer_name: saleCustomerName(o.customer_name),
          customer_phone: o.phone || o.customer_phone || '',
          customer_address: o.address || null,
          status: mapStatus(o.status),
          subtotal,
          total_amount: totalAmt,
          total: totalAmt,
          grand_total: totalAmt,
          deposit_amount: depAmt,
          deposit_payment_mode: (String(o.payment_mode || 'CASH').toUpperCase()) as PaymentMode,
          ...({ payment_mode: String(o.payment_mode || 'CASH').toUpperCase() } as Record<string, any>),
          delivery_date: o.delivery_date || o.expected_delivery_date || null,
          notes: o.notes || o.remarks || null,
          finalized_order_id: null,
          finalized_at: null,
          cancelled_at: null,
          created_at: o.created_at || new Date().toISOString(),
          is_gst: isGst,
          gst_percentage: gstPercentage,
          gst_amount: gstAmount,
          discount_amount: discountAmount,
          discount_type: discountType,
          discount_value: discountValue,
          delivery_fee: deliveryFee,
          amount_paid: depAmt,
          balance_due: Number(o.balance_due ?? Math.max(0, totalAmt - depAmt)),
          ...metaToOrderFields(o).fields,
          ...({ is_advance: true, coupon_code: o.coupon_code || null, credit_paid_at: o.credit_paid_at || null } as Record<string, any>),
          items: items.length > 0 ? items : [{
            id: `${o.id}-item`,
            advance_order_id: advId,
            product_id: null,
            snapshot_name: 'Item',
            snapshot_desc: null,
            snapshot_price: totalAmt,
            quantity: 1,
          }],
        });
      }

      return results;
    }

    try {
      const rows = await sql`
        SELECT a.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address
        FROM advance_orders a
        JOIN customers c ON c.id = a.customer_id
        ORDER BY a.created_at DESC
      `;
      if (rows.length === 0) return [];

      const ids = rows.map((r: any) => r.id);
      const items = await sql`
        SELECT * FROM advance_order_items WHERE advance_order_id = ANY(${ids})
      `;

      return rows.map((r: any) => ({
        ...r,
        items: (items as AdvanceOrderItemRow[]).filter((i) => i.advance_order_id === r.id),
      })) as AdvanceOrderWithRelations[];
    } catch {
      return [];
    }
  },

  async getAdvanceOrder(id: string): Promise<AdvanceOrderWithRelations | null> {
    const rawId = decodeURIComponent(String(id || '')).trim();
    const cleanId = rawId.replace(/^#/, '').trim();
    const list = await this.listAdvanceOrders();
    const found = list.find(
      (a) =>
        a.id === cleanId ||
        a.id === rawId ||
        a.id.replace(/^#/, '') === cleanId ||
        (a as any).deposit_id === cleanId ||
        (a as any).customer_id === cleanId
    );
    if (!found && isSupabaseConfigured) {
      try {
        const { data: ord } = await supabase
          .from('orders')
          .select('*')
          .or(isUuid(cleanId) ? `id.eq.${cleanId},invoice_no.eq.${cleanId}` : `invoice_no.eq.${cleanId}`)
          .maybeSingle();
        if (ord) {
          const totalAmt = Number(ord.total || ord.grand_total || ord.total_amount || 0);
          const depAmt = Number(ord.amount_paid || ord.cash_received || ord.deposit_amount || 0);
          let orderItems: any[] = [];
          if (Array.isArray(ord.items)) orderItems = ord.items;
          else if (typeof ord.items === 'string') {
            try { orderItems = JSON.parse(ord.items); } catch {}
          }
          const mappedAdvItems: AdvanceOrderItemRow[] = orderItems.map((it: any, idx: number) => ({
            id: String(it.id || `${ord.id}-item-${idx}`),
            advance_order_id: ord.invoice_no || String(ord.id),
            product_id: it.product_id ? String(it.product_id) : null,
            snapshot_name: it.name || it.product_name || 'Item',
            snapshot_desc: it.desc || null,
            snapshot_price: Number(it.price || it.base_price || 0),
            quantity: Number(it.quantity || it.qty || 1),
            stock_item_id: it.stock_item_id ? String(it.stock_item_id) : null,
            price_tier_id: it.price_tier_id ? String(it.price_tier_id) : null,
            tier_qty_base: it.tier_qty_base != null ? Number(it.tier_qty_base) : null,
            sell_type: it.sell_type === 'LOOSE' || it.sell_type === 'PACKAGED' ? it.sell_type : null,
            unit: it.unit || null,            image_url: typeof it.image_url === 'string' ? it.image_url : null, ...lineTaxFields(it),
          }));

          const rawSubtotal = Number(ord.subtotal || (mappedAdvItems.reduce((sum: number, it: any) => sum + (it.snapshot_price * it.quantity), 0)) || totalAmt);
          const isGst = Boolean(
            ord.gst_enabled ||
            ord.is_gst ||
            Number(ord.total_gst || ord.gst_amount || 0) > 0 ||
            (ord.gst_enabled == null && ord.is_gst == null && totalAmt > 0 && rawSubtotal > 0 && totalAmt > rawSubtotal)
          );
          const gstAmount = Number(
            ord.total_gst ||
            ord.gst_amount ||
            (isGst && totalAmt > rawSubtotal ? totalAmt - rawSubtotal : 0)
          );
          const subtotal = rawSubtotal > 0 && (rawSubtotal !== totalAmt || gstAmount === 0)
            ? rawSubtotal
            : (gstAmount > 0 ? totalAmt - gstAmount : totalAmt);
          const gstPercentage = Number(
            metaToOrderFields(ord).gstPercentage ||
            ord.gst_percentage ||
            ord.gst_rate ||
            (gstAmount > 0 && subtotal > 0 ? estimateGstPercent(gstAmount, totalAmt, ord) : (isGst ? 18 : 0))
          );

          return {
            id: ord.invoice_no || String(ord.id),
            customer_id: String(ord.user_id || ord.id),
            customer_name: saleCustomerName(ord.customer_name),
            customer_phone: ord.phone || '',
            customer_address: ord.address || null,
            status: mapStatus(ord.status),
            subtotal,
            total_amount: totalAmt,
            total: totalAmt,
            grand_total: totalAmt,
            deposit_amount: depAmt,
            deposit_payment_mode: (String(ord.payment_mode || 'CASH').toUpperCase()) as PaymentMode,
            ...({ payment_mode: String(ord.payment_mode || 'CASH').toUpperCase() } as Record<string, any>),
            delivery_date: ord.delivery_date || ord.expected_delivery_date || null,
            notes: ord.notes || null,
            finalized_order_id: null,
            finalized_at: null,
            cancelled_at: null,
            created_at: ord.created_at || new Date().toISOString(),
            is_gst: isGst,
            gst_percentage: gstPercentage,
            gst_amount: gstAmount,
            discount_amount: Number(ord.discount_amount ?? ord.manual_discount_amount ?? 0),
            discount_type: ord.manual_discount_type === 'percent' ? 'PERCENT' : 'FIXED',
            discount_value: Number(ord.manual_discount_value || 0),
            delivery_fee: Number(ord.delivery_charge || ord.delivery_fee || 0),
            amount_paid: depAmt,
            balance_due: Number(ord.balance_due ?? Math.max(0, totalAmt - depAmt)),
            ...metaToOrderFields(ord).fields,
            credit_paid_at: ord.credit_paid_at || null,
            is_advance: true,
            items: mappedAdvItems.length > 0 ? mappedAdvItems : [{
              id: `${ord.id}-item`,
              advance_order_id: ord.invoice_no || String(ord.id),
              product_id: null,
              snapshot_name: 'Item',
              snapshot_desc: null,
              snapshot_price: totalAmt,
              quantity: 1,
            }],
          } as any;
        }
      } catch {}
    }
    return found || null;
  },

  async advanceOrderIdExists(id: string): Promise<boolean> {
    const order = await this.getAdvanceOrder(id);
    return !!order;
  },

  async createAdvanceOrder(payload: {
    /** Retry key of this save: the same key never makes a second advance order. */
    clientRef: string;
    actor?: string | null;
    customerName: string;
    customerPhone: string;
    customerAddress?: string | null;
    subtotal: number;
    totalAmount: number;
    depositAmount: number;
    depositPaymentMode: PaymentMode;
    deliveryDate: string | null;
    notes: string | null;
    isGst?: boolean;
    gstPercentage?: number;
    gstAmount?: number;
    discountAmount?: number;
    discountType?: 'PERCENT' | 'FIXED';
    discountValue?: number;
    manualDiscountAmount?: number;
    couponDiscountAmount?: number;
    couponCode?: string | null;
    taxMode?: 'exclusive' | 'inclusive';
    depositSplitCash?: number;
    depositSplitGpay?: number;
    deliveryFee?: number;
    saleType?: SaleType | null;
    customerGstin?: string | null;
    items: {
      product_id: string | null;
      snapshot_name: string;
      snapshot_desc: string | null;
      snapshot_price: number;
      quantity: number;
      stock_item_id?: string | null;
      sell_type?: SellType | null;
      unit?: string | null;
      price_tier_id?: string | null;
      tier_qty_base?: number | null;
      image_url?: string | null;
      gst_rate?: number | null;
      tax_mode?: string | null;
      hsn_code?: string | null;
      price_type?: string | null;
    }[];
  }, checkCoupon?: () => Promise<void>): Promise<{ advanceOrderId: string; duplicate?: boolean; couponRecorded?: boolean }> {
    // Only for a database without the 2026-12-23 update (and the local fallback): the old DEP reference.
    let advanceOrderId = legacyDepositNo();
    if (isSupabaseConfigured) {
      try {
        const firstItem = payload.items[0];
        const structuredItems = payload.items.map((i) => ({
          name: i.snapshot_name,
          desc: i.snapshot_desc,
          price: i.snapshot_price,
          qty: i.quantity,
          product_id: i.product_id,
          stock_item_id: i.stock_item_id || null,
          sell_type: i.sell_type || null,
          unit: i.unit || null,
          price_tier_id: i.price_tier_id || null,
          tier_qty_base: i.tier_qty_base ?? null,
          image_url: i.image_url && /^https?:\/\//i.test(i.image_url) ? i.image_url : null,
          // Each line's GST and price list go with the advance, so the final invoice bills it the same way.
          ...lineTaxFields(i),
        }));
        const advSaleType = normalizeSaleType(payload.saleType);
        const advGstin = (payload.customerGstin || '').replace(/\s/g, '').toUpperCase() || null;

        // Calculate a safe expected delivery date (advance_orders has NOT NULL constraint on expected_delivery_date)
        let deliveryDateStr = payload.deliveryDate;
        if (!deliveryDateStr || !deliveryDateStr.trim()) {
          const d = new Date();
          d.setDate(d.getDate() + 7);
          deliveryDateStr = d.toISOString().split('T')[0];
        }

        const isGst = Boolean(payload.isGst || (payload.gstAmount && payload.gstAmount > 0));
        const advOrdRow: Record<string, any> = {
          invoice_no: 'AUTO',
          customer_name: realCustomerName(payload.customerName),
          phone: payload.customerPhone.trim() || '',
          address: payload.customerAddress?.trim() || '',
          order_mode: 'offline',
          order_type: 'ADVANCE',
          is_advance: true,
          status: 'PENDING',
          balance_due: Math.max(0, payload.totalAmount - payload.depositAmount),
          amount_paid: payload.depositAmount,
          subtotal: payload.subtotal,
          total: payload.totalAmount,
          discount_amount: payload.discountAmount || 0,
          manual_discount_amount: Number(payload.manualDiscountAmount) || 0,
          manual_discount_type: payload.discountType === 'PERCENT' ? 'percent' : 'flat',
          manual_discount_value: payload.discountValue || 0,
          coupon_code: payload.couponCode || null,
          split_details: buildSplitDetails({
            cash: payload.depositPaymentMode === 'SPLIT' ? Number(payload.depositSplitCash) || 0 : undefined,
            gpay: payload.depositPaymentMode === 'SPLIT' ? Number(payload.depositSplitGpay) || 0 : undefined,
            gstPercentage: isGst ? Number(payload.gstPercentage) || 0 : 0,
            manualDiscount: payload.manualDiscountAmount !== undefined ? Number(payload.manualDiscountAmount) || 0 : Number(payload.discountAmount) || 0,
            couponDiscount: Number(payload.couponDiscountAmount) || 0,
            taxMode: payload.taxMode,
            saleType: advSaleType,
            gstin: advGstin,
            createdBy: payload.actor,
          }),
          sale_type: advSaleType,
          customer_gstin: advGstin,
          gst_enabled: isGst,
          total_gst: isGst ? (payload.gstAmount || 0) : 0,
          gst_amount: isGst ? (payload.gstAmount || 0) : 0,
          delivery_charge: payload.deliveryFee || 0,
          payment_mode: payload.depositPaymentMode,
          payment_method: payload.depositPaymentMode.toLowerCase(),
          cash_received: payload.depositAmount,
          notes: payload.notes || null,
          items: structuredItems,
          created_at: new Date().toISOString(),
        };

        // Number, bill, deposit record and coupon in ONE transaction. The number is the next INV one,
        // from the same counter as every other bill.
        const { data: saved, error: saveErr } = await supabase.rpc('rnr_save_advance_order', {
          p_order: {
            ...advOrdRow,
            client_ref: payload.clientRef,
            ...(hasLineTax(structuredItems as any[]) ? { tax_version: '2' } : {}),
          },
          p_items: structuredItems,
          p_advance: { expected_delivery_date: deliveryDateStr, remarks: payload.notes || '' },
          p_actor: payload.actor || null,
        });
        if (!saveErr && saved) {
          return {
            advanceOrderId: (saved as any).order.invoice_no,
            duplicate: Boolean((saved as any).duplicate),
            couponRecorded: true,
          };
        }
        if (!isMissingFunction(saveErr)) {
          if (/COUPON_INVALID/.test(String(saveErr?.message || ''))) {
            throw new SaleError(String(saveErr?.message).replace(/^.*COUPON_INVALID:\s*/, 'Coupon not applied: '));
          }
          throw new SaleError(friendlyStockError(saveErr || 'The advance order could not be saved.'));
        }

        // Database without the 2026-12-23 update: save it the old way, with a DEP reference.
        console.warn('Advance order saved with a DEP reference:', ONE_NUMBER_MIGRATION_HINT);
        await checkCoupon?.(); // the updated database checks the coupon itself, after recognising a retry
        for (let i = 0; i < 5 && (await this.advanceOrderIdExists(advanceOrderId)); i++) advanceOrderId = legacyDepositNo();
        advOrdRow.invoice_no = advanceOrderId;

        // 1. Insert into dedicated advance_orders table
        // Note: remaining_balance is a GENERATED column in Postgres, so it must NOT be in insert payload.
        // product_id does NOT exist in advance_orders schema, so it is omitted.
        const { error: advErr } = await supabase.from('advance_orders').insert({
          deposit_id: advanceOrderId,
          customer_name: realCustomerName(payload.customerName),
          phone: payload.customerPhone.trim() || '',
          address: payload.customerAddress?.trim() || '',
          product_name: firstItem?.snapshot_name || 'Item',
          products: structuredItems,
          total_amount: payload.totalAmount,
          deposit_amount: payload.depositAmount,
          expected_delivery_date: deliveryDateStr,
          remarks: payload.notes || '',
          status: 'pending_deposit',
        });

        if (advErr) {
          console.warn('Supabase advance_orders table insert failed:', advErr.message, advErr.details);
        }

        // 2. Also dual-persist to orders table with all query reconciliation flags:
        // order_type: 'ADVANCE', invoice_no: DEP-..., status: 'PENDING'
        try {
          let { error: ordErr } = await supabase.from('orders').insert(advOrdRow);
          if (ordErr && (ordErr.code === 'PGRST204' || /amount_paid|balance_due|is_advance|sale_type|customer_gstin/i.test(ordErr.message))) {
            // Older database (2026-12-20 update not run): Retail/Wholesale and GSTIN stay in split_details.
            const { amount_paid, balance_due, is_advance, sale_type, customer_gstin, ...safeAdvOrdRow } = advOrdRow;
            const retry = await supabase.from('orders').insert(safeAdvOrdRow);
            ordErr = retry.error;
          }
          if (ordErr) {
            console.warn('Supabase orders dual-insert for advance order:', ordErr.message);
          }
        } catch (dualErr) {
          console.warn('Supabase orders dual-insert error:', dualErr);
        }

        return { advanceOrderId };
      } catch (err) {
        // Never report a saved advance order when nothing was saved.
        console.warn('Supabase createAdvanceOrder failed:', err);
        throw err;
      }
    }

    try {
      const customer = await this.upsertCustomer(
        payload.customerName,
        payload.customerPhone,
        payload.customerAddress,
      );

      await sql`
        INSERT INTO advance_orders (
          id, customer_id, status, subtotal, total_amount, deposit_amount,
          deposit_payment_mode, delivery_date, notes
        ) VALUES (
          ${advanceOrderId}, ${customer.id}, 'PENDING',
          ${payload.subtotal}, ${payload.totalAmount}, ${payload.depositAmount},
          ${payload.depositPaymentMode}, ${payload.deliveryDate}, ${payload.notes}
        )
      `;

      await Promise.all(
        payload.items.map((it) =>
          sql`
            INSERT INTO advance_order_items (
              id, advance_order_id, product_id, snapshot_name, snapshot_desc, snapshot_price, quantity
            ) VALUES (
              ${uid()}, ${advanceOrderId}, ${it.product_id},
              ${it.snapshot_name}, ${it.snapshot_desc}, ${it.snapshot_price}, ${it.quantity}
            )
          `
        ),
      );
    } catch {
      // ignore
    }

    return { advanceOrderId };
  },

  async updateAdvanceOrderStatus(id: string, status: AdvanceOrderStatus): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        const hmStatus = status === 'COMPLETED' ? 'completed' : status === 'CANCELLED' ? 'cancelled' : status === 'READY' ? 'ready_for_delivery' : 'pending_deposit';

        // When marked COMPLETED, fetch order total to recognize full payment and zero balance
        let orderTotal = 0;
        let ordRows: any[] | null = null;
        let advRows: any[] | null = null;
        try {
          let sel = supabase.from('orders').select('id, total, grand_total, deposit_amount, amount_paid');
          if (isUuid(id)) {
            sel = sel.or(keyFilter(id));
          } else {
            sel = sel.eq('invoice_no', id);
          }
          const { data } = await sel.limit(1);
          ordRows = data;
          if (ordRows && ordRows[0]) {
            orderTotal = Number(ordRows[0].total ?? ordRows[0].grand_total ?? 0);
          }
        } catch {
          // ignore
        }

        if (!orderTotal) {
          try {
            let selAdv = supabase.from('advance_orders').select('id, total_amount, deposit_amount');
            if (isUuid(id)) {
              selAdv = selAdv.or(keyFilter(id, 'deposit_id'));
            } else {
              selAdv = selAdv.eq('deposit_id', id);
            }
            const { data } = await selAdv.limit(1);
            advRows = data;
            if (advRows && advRows[0]) {
              orderTotal = Number(advRows[0].total_amount ?? 0);
            }
          } catch {
            // ignore
          }
        }

        const advUpdates: Record<string, any> = {
          status: hmStatus,
          updated_at: new Date().toISOString(),
          ...(status === 'COMPLETED' ? { completed_at: new Date().toISOString() } : {}),
        };

        let qAdv = supabase.from('advance_orders').update(advUpdates);
        if (isUuid(id)) {
          qAdv = qAdv.or(`id.eq.${id},deposit_id.eq.${id}`);
        } else {
          qAdv = qAdv.eq('deposit_id', id);
        }
        // A settled order shares its number with the final bill: never move it back.
        if (status !== 'COMPLETED') qAdv = qAdv.neq('status', 'completed');
        const { error: advErr } = await qAdv;
        if (advErr) console.warn('Supabase advance_orders update error:', advErr);

        const ordUpdates: any = {
          status: status === 'COMPLETED' ? 'COMPLETED' : status,
          updated_at: new Date().toISOString(),
        };
        if (status === 'COMPLETED') {
          // Paid / balance intentionally left untouched (static)
        } else if (status === 'PENDING' || status === 'READY') {
          ordUpdates.credit_status = 'outstanding';
          if (orderTotal > 0) {
            const origDep = Number(advRows?.[0]?.deposit_amount ?? ordRows?.[0]?.deposit_amount ?? ordRows?.[0]?.amount_paid ?? 0);
            if (origDep > 0 && origDep < orderTotal) {
              ordUpdates.amount_paid = origDep;
              ordUpdates.cash_received = origDep;
              ordUpdates.balance_due = Math.max(0, orderTotal - origDep);
              advUpdates.deposit_amount = origDep;
            }
          }
        }

        let qOrd = supabase.from('orders').update(ordUpdates);
        if (isUuid(id)) {
          qOrd = qOrd.or(keyFilter(id));
        } else {
          qOrd = qOrd.eq('invoice_no', id);
        }
        if (status !== 'COMPLETED') qOrd = qOrd.neq('status', 'COMPLETED');
        const { error: ordErr } = await qOrd;
        if (ordErr) console.warn('Supabase orders advance update error:', ordErr);
      } catch (e) {
        console.warn('updateAdvanceOrderStatus error:', e);
      }
    }

    try {
      await sql`UPDATE advance_orders SET status = ${status} WHERE id = ${id}`;
    } catch {
      // ignore
    }
  },

  async cancelAdvanceOrder(id: string): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        let qAdv = supabase.from('advance_orders').update({
          status: 'cancelled',
          updated_at: new Date().toISOString(),
        });
        if (isUuid(id)) {
          qAdv = qAdv.or(`id.eq.${id},deposit_id.eq.${id}`);
        } else {
          qAdv = qAdv.eq('deposit_id', id);
        }
        await qAdv.neq('status', 'completed');
      } catch {
        // ignore
      }
      try {
        let qOrd = supabase.from('orders').update({
          status: 'CANCELLED',
          balance_due: 0,
          updated_at: new Date().toISOString(),
        });
        if (isUuid(id)) {
          qOrd = qOrd.or(keyFilter(id));
        } else {
          qOrd = qOrd.eq('invoice_no', id);
        }
        await qOrd.neq('status', 'COMPLETED');
      } catch {
        // ignore
      }
    }

    try {
      await sql`
        UPDATE advance_orders
        SET status = 'CANCELLED', cancelled_at = now()
        WHERE id = ${id}
      `;
    } catch {
      // ignore
    }
  },

  async deleteAdvanceOrder(id: string, actor?: string | null): Promise<void> {
    if (isSupabaseConfigured) {
      if (!isDepositNo(id)) {
        // Settled: this number is the final bill, so delete it like any bill (its stock is put back).
        const { data: bill } = await supabase.from('orders').select('status').or(keyFilter(id)).limit(1).maybeSingle();
        if (String(bill?.status || '').toUpperCase() === 'COMPLETED') return await this.deleteOrder(id, actor);
      }
      try {
        let qAdv = supabase.from('advance_orders').delete();
        if (isUuid(id)) {
          qAdv = qAdv.or(keyFilter(id, 'deposit_id'));
        } else {
          qAdv = qAdv.eq('deposit_id', id);
        }
        await qAdv;
      } catch {
        // ignore
      }
      try {
        let qOrd = supabase.from('orders').delete();
        if (isUuid(id)) {
          qOrd = qOrd.or(keyFilter(id));
        } else {
          qOrd = qOrd.eq('invoice_no', id);
        }
        await qOrd;
      } catch {
        // ignore
      }
    }

    try {
      await sql`DELETE FROM advance_orders WHERE id = ${id}`;
    } catch {
      // ignore
    }
  },

  async finalizeAdvanceOrder(payload: {
    advanceOrderId: string;
    /** 'AUTO' (or empty) = the database gives the next INV number when the balance is settled. */
    invoiceId: string;
    isGst: boolean;
    gstPercentage: number;
    discountType: 'PERCENT' | 'FIXED';
    discountValue: number;
    discountAmount: number;
    deliveryFee: number;
    paymentMode: PaymentMode;
    billDate: string;
    manualDiscountAmount?: number;
    couponDiscountAmount?: number;
    couponCode?: string | null;
    splitCash?: number;
    splitGpay?: number;
    actor?: string | null;
  }): Promise<{ orderId: string }> {
    // Saved with an INV number: the same bill is completed under that number (rnr_settle_advance).
    const sameNumber = !isDepositNo(payload.advanceOrderId);
    // Idempotency check: if an order with this reference number or invoiceId already exists, do not duplicate
    if (isSupabaseConfigured && !sameNumber) {
      try {
        const { data: existing } = await supabase
          .from('orders')
          .select('invoice_no, id')
          .or(
            payload.invoiceId && payload.invoiceId !== 'AUTO'
              ? `reference_number.eq.${payload.advanceOrderId},invoice_no.eq.${payload.invoiceId}`
              : `reference_number.eq.${payload.advanceOrderId}`,
          )
          .limit(1)
          .maybeSingle();
        if (existing) {
          await this.updateAdvanceOrderStatus(payload.advanceOrderId, 'COMPLETED');
          return { orderId: existing.invoice_no || payload.invoiceId };
        }
      } catch {}
    }

    const advance = await this.getAdvanceOrder(payload.advanceOrderId);
    if (!advance) throw new Error('Advance order not found');
    if (sameNumber && advance.status === 'COMPLETED') return { orderId: advance.id };

    const cart: CartItem[] = advance.items.map((it) => ({
      id: it.id,
      product_id: it.product_id,
      name: it.snapshot_name,
      desc: it.snapshot_desc || '',
      price: Number(it.snapshot_price),
      qty: it.quantity,
      stock_item_id: it.stock_item_id || null,
      sell_type: it.sell_type || null,
      unit: it.unit || undefined,
      // Fixed loose sizes must reach the final invoice too, or the stock check refuses the line.
      price_tier_id: (it as any).price_tier_id || null,
      tier_qty_base: (it as any).tier_qty_base ?? null,
      image_url: (it as any).image_url || null,
      ...lineTaxFields(it),
    }));
    const advMeta = readOrderMeta(advance as any);

    const rawSubtotal = cart.reduce((acc, i) => acc + i.price * i.qty, 0);
    // Reuse the exact discount split saved on the advance bill so the final invoice
    // total always equals the advance total (coupon included).
    const advTotalsFull = calculateOrderTotals(advance);
    const billTaxMode = advTotalsFull.taxMode;
    const manualAmt = payload.manualDiscountAmount ?? advTotalsFull.manualDiscount;
    const couponAmt = payload.couponDiscountAmount ?? advTotalsFull.couponDiscount;
    const orderTotals = calculateOrderTotals({
      items: cart,
      subtotal: rawSubtotal,
      manualDiscount: manualAmt,
      couponDiscount: couponAmt,
      taxMode: billTaxMode,
      discount_type: payload.discountType,
      discount_value: payload.discountValue,
      is_gst: payload.isGst,
      gst_percentage: payload.gstPercentage,
      delivery_fee: payload.deliveryFee,
    });

    // How the earlier deposit and the closing balance were each paid.
    const depositModeRaw = String((advance as any).deposit_payment_mode || (advance as any).payment_mode || 'CASH').toUpperCase();
    const depMode = depositModeRaw === 'GPAY' || depositModeRaw === 'SPLIT' ? depositModeRaw : 'CASH';
    const depPaid = advTotalsFull.paid;
    const depCash = depMode === 'SPLIT' ? Number((advance as any).split_cash) || 0 : depMode === 'GPAY' ? 0 : depPaid;
    const depGpay = depMode === 'SPLIT' ? Number((advance as any).split_gpay) || 0 : depMode === 'GPAY' ? depPaid : 0;
    const balanceNow = Math.max(0, Math.round((orderTotals.total - depPaid) * 100) / 100);
    const balMode: 'CASH' | 'GPAY' | 'SPLIT' = payload.paymentMode === 'GPAY' || payload.paymentMode === 'SPLIT' ? payload.paymentMode : 'CASH';
    const balCash = balMode === 'SPLIT' ? Number(payload.splitCash) || 0 : balMode === 'GPAY' ? 0 : balanceNow;
    const balGpay = balMode === 'SPLIT' ? Number(payload.splitGpay) || 0 : balMode === 'GPAY' ? balanceNow : 0;
    if (balMode === 'SPLIT' && Math.abs(balCash + balGpay - balanceNow) > 0.009) {
      throw new Error('Split amounts must add up to the balance due');
    }
    const overallCash = Math.round((depCash + balCash) * 100) / 100;
    const overallGpay = Math.round((depGpay + balGpay) * 100) / 100;
    const overallMode: PaymentMode = overallCash > 0 && overallGpay > 0 ? 'SPLIT' : overallGpay > 0 ? 'GPAY' : 'CASH';

    const { orderId } = await this.submitOrder({
      // An older advance (DEP reference) has no invoice number yet: it gets the next one now.
      orderId: sameNumber ? advance.id : payload.invoiceId || 'AUTO',
      settleAdvanceNo: sameNumber ? advance.id : null,
      clientRef: sameNumber ? null : `ADV:${payload.advanceOrderId}`,
      saleType: normalizeSaleType(advMeta.saleType),
      customerGstin: advMeta.gstin || null,
      customerName: advance.customer_name,
      customerPhone: advance.customer_phone,
      customerAddress: advance.customer_address,
      source: 'OFFLINE',
      isGst: payload.isGst,
      billDate: payload.billDate,
      items: cart,
      discountType: payload.discountType,
      discountValue: payload.discountValue,
      discountAmount: orderTotals.discount,
      gstPercentage: payload.isGst ? orderTotals.gstRate : 0,
      gstAmount: orderTotals.gst,
      deliveryFee: orderTotals.deliveryFee,
      grandTotal: orderTotals.total,
      cashReceived: orderTotals.total,
      paymentMode: overallMode,
      splitCash: overallMode === 'SPLIT' ? overallCash : 0,
      splitGpay: overallMode === 'SPLIT' ? overallGpay : 0,
      manualDiscountAmount: orderTotals.manualDiscount,
      couponDiscountAmount: orderTotals.couponDiscount,
      couponCode: payload.couponCode || (advance as any).coupon_code || null,
      taxMode: billTaxMode,
      advancePaidEarlier: advTotalsFull.paid,
      advanceMode: depMode,
      advanceCash: depCash,
      advanceGpay: depGpay,
      settlePayment: {
        mode: balMode,
        cash: balCash,
        gpay: balGpay,
        amount: balanceNow,
        at: payload.billDate,
      },
      referenceNumber: sameNumber ? null : payload.advanceOrderId,
      remarks: `Advance order hold completed: #${payload.advanceOrderId}`,
      actor: payload.actor || null,
      // Who booked the advance, not who receives the balance.
      createdBy: advMeta.createdBy || (advance as { created_by?: string | null }).created_by || null,
    });

    if (sameNumber) return { orderId };

    await this.updateAdvanceOrderStatus(payload.advanceOrderId, 'COMPLETED');
    if (isSupabaseConfigured) {
      // Keep the advance (DEP-) receipt in sync: record how the balance was paid.
      try {
        const { data: depRow } = await supabase
          .from('orders')
          .select('id, split_details')
          .eq('invoice_no', payload.advanceOrderId)
          .maybeSingle();
        if (depRow?.id) {
          await supabase
            .from('orders')
            .update({
              credit_paid_at: payload.billDate,
              split_details: buildSplitDetails({
                existing: depRow.split_details,
                settle: { mode: balMode, cash: balCash, gpay: balGpay, amount: balanceNow, at: payload.billDate },
              }),
            })
            .eq('id', depRow.id);
        }
      } catch {}
      try {
        await supabase
          .from('advance_orders')
          .update({
            completed_order_id: orderId,
            invoice_number: orderId,
            status: 'completed',
            deposit_amount: orderTotals.total,
            completed_at: new Date().toISOString(),
          })
          .or(`id.eq.${payload.advanceOrderId},deposit_id.eq.${payload.advanceOrderId}`);

        await supabase
          .from('orders')
          .update({
            status: 'COMPLETED',
            cash_received: orderTotals.total,
            amount_paid: orderTotals.total,
            balance_due: 0,
            updated_at: new Date().toISOString(),
          })
          .or(`invoice_no.eq.${payload.advanceOrderId},id.eq.${payload.advanceOrderId}`);
      } catch {}
    }

    return { orderId };
  },

  // â”€â”€ OUTSTANDING CREDITS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  /** Part or full payment of a credit bill. The bill keeps its invoice number whatever is paid. */
  async recordCreditPayment(orderId: string, payment: SettlementPayment, actor?: string | null): Promise<any> {
    if (!isSupabaseConfigured) throw new Error('Database not connected');
    const { data, error } = await supabase.rpc('rnr_record_credit_payment', {
      p_order_id: orderId,
      p_mode: payment.mode,
      p_amount: payment.amount ?? null,
      p_cash: payment.cash || 0,
      p_gpay: payment.gpay || 0,
      p_key: payment.key || null,
      p_actor: actor || null,
    });
    if (!error && data) return (data as any).order;
    if (!isMissingFunction(error)) throw new Error(friendlyStockError(error || 'The payment could not be saved.'));

    // Database without the 2026-12-23 update: full payments only, as before.
    const { data: row, error: rowErr } = await supabase.from('orders').select('*').or(keyFilter(orderId)).limit(1).maybeSingle();
    if (rowErr || !row) throw new Error(rowErr?.message || 'Credit bill not found.');
    if (payment.amount !== undefined && Math.abs(payment.amount - calculateOrderTotals(row).balance) > 0.009) {
      throw new Error(ONE_NUMBER_MIGRATION_HINT);
    }
    return await completeOrder(supabase, row, payment);
  },

  async updateCreditDueDate(orderId: string, dueDate: string): Promise<void> {
    if (isSupabaseConfigured) {
      try {
        const { error } = await supabase
          .from('orders')
          .update({
            // keep both columns in sync - readers prefer due_date, so a stale one hides the change
            due_date: dueDate || null,
            credit_due_date: dueDate || null,
            updated_at: new Date().toISOString(),
          })
          .or(keyFilter(orderId));
        if (error) {
          console.warn('Supabase updateCreditDueDate failed:', error);
          throw new Error(error.message);
        }
      } catch (e) {
        console.warn('Supabase updateCreditDueDate error:', e);
      }
    }
  },
};
