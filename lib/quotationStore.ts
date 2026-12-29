// Server-side reads and writes for quotations. Writes go only through the database functions
// rnr_save_quotation / rnr_convert_quotation (the tables are read-only for the app's key).
import { isSupabaseConfigured, supabase } from './supabase';
import { friendlyQuotationError, quotationFromRow, type Quotation, type QuotationInput } from './quotations';

const NOT_CONNECTED = 'Database not connected.';
const QUOTATION_V3_HINT =
  'Quotations with item GST and delivery charges need the 2026-12-20 database update: run supabase_migrations/2026-12-20_retail_wholesale_gst_invoices.sql in Supabase, then try again.';

export async function listQuotations(): Promise<Quotation[]> {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase
    .from('quotations')
    .select('*, quotation_items(*)')
    .order('created_at', { ascending: false })
    .limit(2000);
  if (error) throw new Error(friendlyQuotationError(error));
  return (data || []).map((r: any) => ({ ...quotationFromRow(r, r.quotation_items || []), created_by: r.created_by || null }));
}

export async function getQuotation(id: string): Promise<Quotation | null> {
  if (!isSupabaseConfigured) return null;
  const clean = String(id || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);
  if (!isUuid) return null; // shared links use the long id, never the guessable QT number
  const { data, error } = await supabase.from('quotations').select('*, quotation_items(*)').eq('id', clean).maybeSingle();
  if (error) throw new Error(friendlyQuotationError(error));
  return data ? quotationFromRow(data, (data as any).quotation_items || []) : null;
}

export async function saveQuotation(input: QuotationInput, actor: string | null): Promise<Quotation> {
  if (!isSupabaseConfigured) throw new Error(NOT_CONNECTED);
  const header = {
    id: input.id || null,
    customer_name: input.customer_name,
    phone: input.phone,
    address: input.address || null,
    customer_gstin: input.customer_gstin || null,
    quotation_date: input.quotation_date,
    valid_until: input.valid_until,
    is_gst: Boolean(input.is_gst),
    gst_percentage: Number(input.gst_percentage) || 0,
    tax_mode: input.tax_mode,
    discount_type: input.discount_type,
    discount_value: Number(input.discount_value) || 0,
    coupon_code: (input.coupon_code || '').trim().toUpperCase() || null,
    notes: input.notes || null,
    sale_type: input.sale_type === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
    delivery_charge: Math.max(0, Math.round((Number(input.delivery_charge) || 0) * 100) / 100),
  };
  const items = (input.items || []).map((l) => ({
    product_id: l.product_id || null,
    stock_item_id: l.stock_item_id || null,
    price_tier_id: l.price_tier_id || null,
    tier_qty_base: l.tier_qty_base ?? null,
    sell_type: l.sell_type || null,
    name: l.name,
    description: l.description || null,
    quantity: Number(l.quantity),
    unit: l.unit || null,
    rate: Number(l.rate),
    image_url: l.image_url || null,
    gst_rate: Number(l.gst_rate) || 0,
    tax_mode: l.tax_mode === 'exclusive' ? 'exclusive' : 'inclusive',
    hsn_code: l.hsn_code || null,
    price_type: l.price_type === 'WHOLESALE' ? 'WHOLESALE' : l.price_type === 'RETAIL' ? 'RETAIL' : header.sale_type,
  }));
  // Item GST / delivery / Retail-Wholesale need the 2026-12-20 update: check before saving anything.
  const probe = await supabase.from('quotations').select('delivery_charge, sale_type').limit(1);
  if (probe.error && /delivery_charge|sale_type|column|schema cache/i.test(probe.error.message || '')) {
    throw new Error(QUOTATION_V3_HINT);
  }
  const { data, error } = await supabase.rpc('rnr_save_quotation', { p_quotation: header, p_items: items, p_actor: actor });
  if (error || !data) throw new Error(friendlyQuotationError(error || 'The quotation could not be saved.'));
  // An older database ignores item GST / delivery / Retail-Wholesale: say so instead of dropping them.
  // An older database ignores the coupon: say so instead of silently dropping it.
  if (header.coupon_code && !('coupon_code' in ((data as any).quotation || {}))) {
    throw new Error('Coupons on quotations need a database update: run supabase_migrations/2026-12-19_coupons_quotations.sql in Supabase, then try again.');
  }
  return quotationFromRow((data as any).quotation, (data as any).items || []);
}
