"use server";

import { randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { dbStore } from "@/lib/dbStore";
import type { ShopPrefs } from "@/lib/shopPrefs";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { validateCoupon } from "@/lib/services/couponService";
import { clearRoleCookie, currentRole, setRoleCookie } from "@/lib/session";
import { getQuotation, listQuotations, saveQuotation as storeSaveQuotation } from "@/lib/quotationStore";
import type { Quotation, QuotationInput } from "@/lib/quotations";
import { friendlyQuotationError } from "@/lib/quotations";
import { gstinProblem } from "@/lib/gst";
import type { SettlementPayment } from "@/lib/completeOrder";
import { Product, ProductVariant, OrderWithRelations, CartItem, Expense, PaymentMode, Category, AdvanceOrderWithRelations, AdvanceOrderStatus, StockItemInput, StockAdjustType } from "@/lib/types";

// Helper to serialize Date objects from Postgres to strings
function serialize<T>(data: T): T {
  if (data === null || data === undefined) return data;
  return JSON.parse(JSON.stringify(data));
}

const MISSING_COLUMNS_HINT =
  "The database is missing the new settings columns. Run the \"J. SETTINGS\" part of supabase_NEW_PROJECT_SETUP.sql in the Supabase SQL Editor.";

const hashPasscode = (passcode: string) => {
  const salt = randomBytes(16).toString("hex");
  return `${salt}$${scryptSync(passcode, salt, 32).toString("hex")}`;
};

const matchesHash = (passcode: string, stored: string) => {
  const [salt, hash] = (stored || "").split("$");
  if (!salt || !hash) return false;
  const a = scryptSync(passcode, salt, 32);
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Passcodes changed in Store Settings live (hashed) in the database; otherwise the env values apply. */
async function readPasscodeHashes(): Promise<{ admin: string; staff: string; sales: string }> {
  if (!isSupabaseConfigured) return { admin: "", staff: "", sales: "" };
  try {
    const { data } = await supabase.from("store_settings").select("admin_passcode_hash, staff_passcode_hash").eq("id", 1).maybeSingle();
    // The Sales passcode column comes with the 2026-12-20 update; read it on its own so an older database still logs admin / staff in.
    const { data: s } = await supabase.from("store_settings").select("sales_passcode_hash").eq("id", 1).maybeSingle();
    return {
      admin: (data as any)?.admin_passcode_hash || "",
      staff: (data as any)?.staff_passcode_hash || "",
      sales: (s as any)?.sales_passcode_hash || "",
    };
  } catch {
    return { admin: "", staff: "", sales: "" };
  }
}

/**
 * The first passcodes come from the server environment (ADMIN_PASSCODE / STAFF_PASSCODE /
 * SALES_PASSCODE), never from the browser code. Once a passcode is changed in Settings, only
 * its hash in the database counts. Sales starts as "Sales 123" (spaces are ignored when typed).
 */
const envPasscode = (role: PasscodeRole): string =>
  role === "admin"
    ? process.env.ADMIN_PASSCODE || "admin123"
    : role === "staff"
      ? process.env.STAFF_PASSCODE || process.env.NEXT_PUBLIC_STAFF_PASSCODE || "staff123"
      : (process.env.SALES_PASSCODE || "Sales123").replace(/\s/g, "");

type PasscodeRole = "admin" | "staff" | "sales";

async function roleForPasscode(entered: string): Promise<PasscodeRole | null> {
  const normalized = entered.replace(/\s/g, "");
  if (!normalized) return null;
  const hashes = await readPasscodeHashes();
  for (const role of ["admin", "staff", "sales"] as const) {
    const hash = hashes[role];
    if (hash ? matchesHash(normalized, hash) : normalized === envPasscode(role)) return role;
  }
  return null;
}

export async function verifyPasscode(enteredPasscode: string): Promise<{ success: boolean; role?: PasscodeRole }> {
  const role = await roleForPasscode(enteredPasscode);
  if (role) await setRoleCookie(role);
  return role ? { success: true, role } : { success: false };
}

/** The role this browser really logged in with (signed cookie), so the screen cannot be switched by editing storage. */
export async function sessionRole(): Promise<PasscodeRole | null> {
  return await currentRole();
}

/**
 * What a Sales login may NOT do: settings, users, products, stock, expense details, coupons, birthdays and
 * collecting credit payments. Those server actions call this first. Sales may use Billing, Advance
 * Orders, Quotations, Order History, Outstanding Credits (view) and Analytics.
 */
async function salesBlocked(): Promise<string | null> {
  return (await currentRole()) === "sales" ? "The Sales login cannot do this. Ask admin or staff." : null;
}
async function assertNotSales(): Promise<void> {
  const blocked = await salesBlocked();
  if (blocked) throw new Error(blocked);
}

const LOGIN_AGAIN = "Please log out and log in again.";

/** Bills, advance orders, quotations and expenses are only read by a logged-in admin, staff or sales person. */
async function assertLoggedIn(): Promise<PasscodeRole> {
  const role = await currentRole();
  if (!role) throw new Error(LOGIN_AGAIN);
  return role;
}

/** Logging out also drops the signed role cookie. */
export async function endSession(): Promise<void> {
  await clearRoleCookie();
}

/** Changes the admin or staff passcode. The current ADMIN passcode must be supplied. */
export async function changePasscode(
  target: "staff" | "admin" | "sales",
  currentAdminPasscode: string,
  newPasscode: string,
): Promise<{ success: boolean; error?: string }> {
  if ((await roleForPasscode(currentAdminPasscode)) !== "admin") {
    return { success: false, error: "The current admin passcode is incorrect." };
  }
  const next = (newPasscode || "").trim();
  if (next.length < 4 || /\s/.test(next)) {
    return { success: false, error: "The new passcode needs at least 4 characters and no spaces." };
  }
  if (!isSupabaseConfigured) return { success: false, error: "Database not connected" };
  // Admin and staff must never share one passcode.
  const other = await roleForPasscode(next);
  if (other && other !== target) {
    return { success: false, error: `That passcode is already used for ${other}. Choose a different one.` };
  }
  const column = target === "admin" ? "admin_passcode_hash" : target === "sales" ? "sales_passcode_hash" : "staff_passcode_hash";
  const { error } = await supabase.from("store_settings").update({ [column]: hashPasscode(next) }).eq("id", 1);
  if (error) {
    if (target === "sales" && /column|schema cache/i.test(error.message)) {
      return { success: false, error: "The Sales passcode needs the 2026-12-20 database update. Run supabase_migrations/2026-12-20_retail_wholesale_gst_invoices.sql in Supabase, then try again." };
    }
    return { success: false, error: /column|schema cache/i.test(error.message) ? MISSING_COLUMNS_HINT : error.message };
  }
  return { success: true };
}

/** Saves the billing defaults and stock-alert switches (shared by every device). */
export async function saveShopPrefs(prefs: ShopPrefs): Promise<{ success: boolean; error?: string }> {
  {
    const blocked = await salesBlocked();
    if (blocked) return { success: false, error: blocked };
  }
  if (!isSupabaseConfigured) return { success: false, error: "Database not connected" };
  const { error } = await supabase
    .from("store_settings")
    .update({
      gst_default: prefs.gstDefault,
      tax_mode: prefs.taxMode,
      gst_rate: prefs.gstRate,
      low_stock_alarm: prefs.lowStockAlarm,
      alarm_sound: prefs.alarmSound,
      low_stock_default: prefs.defaultStockLimit,
    })
    .eq("id", 1);
  if (error) {
    return { success: false, error: /column|schema cache/i.test(error.message) ? MISSING_COLUMNS_HINT : error.message };
  }
  return { success: true };
}

// Categories
export async function fetchCategories(): Promise<Category[]> {
  return serialize(await dbStore.listCategories());
}

export async function createCategory(name: string): Promise<Category> {
  await assertNotSales();
  return serialize(await dbStore.addCategory(name.trim()));
}

export async function renameCategory(id: string, name: string): Promise<Category | null> {
  await assertNotSales();
  return serialize(await dbStore.updateCategory(id, name.trim()));
}

export async function removeCategory(id: string): Promise<void> {
  await assertNotSales();
  return await dbStore.deleteCategory(id);
}

// Products
export async function fetchProducts(): Promise<Product[]> {
  return serialize(await dbStore.listProducts());
}

export async function createProduct(data: {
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
  await assertNotSales();
  return serialize(await dbStore.addProduct(data));
}

export async function editProduct(id: string, data: Partial<Product>): Promise<Product | null> {
  await assertNotSales();
  return serialize(await dbStore.updateProduct(id, data));
}

export async function removeProduct(id: string): Promise<void> {
  await assertNotSales();
  return await dbStore.deleteProduct(id);
}

export async function adjustProductStock(data: {
  productId: string | number;
  adjustment: number;
  reason: string;
  referenceId?: string;
  oldQuantity: number;
  newQuantity: number;
}): Promise<void> {
  await assertNotSales();
  return await dbStore.adjustStock(data);
}

/** Stock-adjust dialog for one variant of a product. */
export async function setVariantStock(data: {
  productId: string;
  variantId: string;
  newStock: number;
  type: 'RESTOCK' | 'RETURN' | 'DAMAGE' | 'CORRECTION';
  note?: string | null;
}): Promise<void> {
  await assertNotSales();
  return await dbStore.setVariantStock(data);
}

/** Saves a product with its selling options (Loose / package sizes). Returns an error message instead of throwing. */
export async function saveProductWithOptions(data: {
  id?: string | null;
  name: string;
  description: string | null;
  category: string;
  name_ta?: string | null;
  show_in_billing?: boolean;
  stock_items: StockItemInput[];
  actor?: string | null;
  hsn_code?: string | null;
  gst_rate?: number | null;
  gst_mode?: 'inclusive' | 'exclusive' | null;
}): Promise<{ product?: Product; error?: string }> {
  const blocked = await salesBlocked();
  if (blocked) return { error: blocked };
  try {
    return { product: serialize(await dbStore.saveProductWithOptions(data)) };
  } catch (e) {
    return { error: (e as Error)?.message || 'Could not save the product.' };
  }
}

/** Stock adjustment on one selling option (amount in mg / ml / packs). Retry-safe by `key`. */
export async function adjustStockItem(data: {
  itemId: string;
  type: StockAdjustType;
  qtyBase: number;
  reference?: string | null;
  notes?: string | null;
  actor?: string | null;
  key: string;
}): Promise<{ success: boolean; duplicate?: boolean; error?: string }> {
  {
    const blocked = await salesBlocked();
    if (blocked) return { success: false, error: blocked };
  }
  try {
    const r = await dbStore.adjustStockItem(data);
    return { success: true, duplicate: r.duplicate };
  } catch (e) {
    return { success: false, error: (e as Error)?.message || 'Could not adjust stock.' };
  }
}

/** Packs loose stock into packs of the same product. Retry-safe by `key`. */
export async function packLooseStock(data: {
  looseItemId: string;
  packItemId: string;
  packs: number;
  notes?: string | null;
  actor?: string | null;
  key: string;
}): Promise<{ success: boolean; duplicate?: boolean; error?: string }> {
  {
    const blocked = await salesBlocked();
    if (blocked) return { success: false, error: blocked };
  }
  try {
    const r = await dbStore.packStock(data);
    return { success: true, duplicate: r.duplicate };
  } catch (e) {
    return { success: false, error: (e as Error)?.message || 'Could not pack the stock.' };
  }
}

export type StockMovementRow = {
  id: string;
  product_id: string | null;
  product_name: string;
  old_quantity: number | null;
  new_quantity: number | null;
  adjustment: number;
  reason: string;
  reference_id: string | null;
  created_at: string;
  // Loose / packaged movements (null on rows written before that update)
  stock_item_id: string | null;
  movement_type: string | null;
  sell_type: 'LOOSE' | 'PACKAGED' | null;
  item_label: string | null;
  quantity: number | null; // signed change in base units
  qty_before: number | null;
  qty_after: number | null;
  unit: string | null; // mg | ml | pack
  pack_type: string | null;
  actor: string | null;
  notes: string | null;
  /** Sale / cancelled sale: the bill's Retail / Wholesale (null for other movements or older databases). */
  sale_type?: 'RETAIL' | 'WHOLESALE' | null;
};

/** Stock change history (newest first) with product names attached. */
export async function fetchStockMovements(): Promise<StockMovementRow[]> {
  {
    const blocked = await salesBlocked();
    if (blocked) return [];
  }
  if (!isSupabaseConfigured) return [];
  try {
    const { data: logs, error } = await supabase
      .from('inventory_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) throw error;
    const { data: products } = await supabase.from('products').select('id, name');
    const names = new Map((products || []).map((p: any) => [String(p.id), String(p.name || '')]));
    const itemIds = Array.from(new Set((logs || []).map((l: any) => l.stock_item_id).filter(Boolean)));
    const packTypes = new Map<string, string | null>();
    if (itemIds.length) {
      const { data: items } = await supabase.from('product_stock_items').select('id, pack_type').in('id', itemIds);
      for (const it of items || []) packTypes.set(String((it as any).id), (it as any).pack_type || null);
    }
    // Sales: Retail / Wholesale from the bill the movement belongs to (stock itself is one shared pool).
    const saleRefs = Array.from(
      new Set(
        (logs || [])
          .filter((l: any) => /SALE|VOID/i.test(String(l.movement_type || l.reason || '')) && l.reference_id)
          .map((l: any) => String(l.reference_id)),
      ),
    );
    const saleTypes = new Map<string, string>();
    for (let i = 0; i < saleRefs.length; i += 200) {
      const chunk = saleRefs.slice(i, i + 200);
      const { data: bills, error: billErr } = await supabase.from('orders').select('invoice_no, sale_type').in('invoice_no', chunk);
      if (billErr) break; // older database without sale_type: the column just stays empty
      for (const b of bills || []) if ((b as any).invoice_no) saleTypes.set(String((b as any).invoice_no), String((b as any).sale_type || 'RETAIL').toUpperCase());
    }
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    return serialize(
      (logs || []).map((l: any) => ({
        id: String(l.id),
        product_id: l.product_id ?? null,
        product_name: names.get(String(l.product_id)) || l.product_name || 'Deleted product',
        old_quantity: l.old_quantity ?? null,
        new_quantity: l.new_quantity ?? null,
        adjustment: Number(l.adjustment || 0),
        reason: String(l.reason || ''),
        reference_id: l.reference_id ?? null,
        created_at: String(l.created_at),
        stock_item_id: l.stock_item_id ?? null,
        movement_type: l.movement_type ?? null,
        sell_type: l.sell_type === 'LOOSE' || l.sell_type === 'PACKAGED' ? l.sell_type : null,
        item_label: l.item_label ?? null,
        quantity: num(l.quantity),
        qty_before: num(l.qty_before),
        qty_after: num(l.qty_after),
        unit: l.unit ?? null,
        pack_type: l.stock_item_id ? packTypes.get(String(l.stock_item_id)) ?? null : null,
        actor: l.actor ?? null,
        notes: l.notes ?? null,
        sale_type: l.reference_id ? ((saleTypes.get(String(l.reference_id)) as 'RETAIL' | 'WHOLESALE' | undefined) ?? null) : null,
      })),
    );
  } catch (err) {
    console.error('Failed to fetch stock movements:', err);
    return [];
  }
}

export async function seedCatalog(): Promise<{
  categoriesSeeded: number;
  productsSeeded: number;
  duplicatesRemoved: number;
  errors: string[];
}> {
  return serialize(await dbStore.seedCatalog());
}

// Orders
export async function fetchOrders(): Promise<OrderWithRelations[]> {
  await assertLoggedIn();
  return serialize(await dbStore.listOrdersWithRelations());
}

/** Only the bills changed since `since` (less data than the whole list on every refresh). */
export async function fetchOrdersDelta(since: string | null) {
  await assertLoggedIn();
  return serialize(await dbStore.listOrdersDelta(since));
}

export async function fetchOrderById(id: string): Promise<OrderWithRelations | null> {
  return serialize(await dbStore.getOrderWithRelations(id));
}

export async function orderIdExists(id: string): Promise<boolean> {
  return await dbStore.orderIdExists(id);
}

export async function submitOrder(payload: {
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
  taxMode?: 'exclusive' | 'inclusive';
  manualDiscountAmount?: number;
  couponDiscountAmount?: number;
  remarks?: string | null;
  referenceNumber?: string | null;
  creditDueDate?: string | null;
  upiVia?: string | null;
  actor?: string | null;
  quotationId?: string | null;
  /** RETAIL / WHOLESALE: the price list used, saved with the bill. */
  saleType?: 'RETAIL' | 'WHOLESALE' | null;
  customerGstin?: string | null;
  /** One id per Complete Sale attempt: a retry returns the same invoice instead of a second one. */
  clientRef?: string | null;
}): Promise<{ orderId: string; id?: string; invoiceNo?: string; duplicate?: boolean; alreadyConverted?: boolean; quotationNo?: string; error?: string }> {
  try {
    const sessionNow = await currentRole();
    // Who made the bill comes from the signed login, never from what the browser sends.
    if (sessionNow) payload = { ...payload, actor: sessionNow };
    if (sessionNow === 'sales') {
      // Sales login: paid bills and quotation conversions, but no credit bills.
      if (String(payload.paymentMode).toUpperCase() === 'CREDIT') return { orderId: '', error: 'A Sales login cannot make credit bills. Ask admin or staff.' };
    }
    if (payload.customerGstin) {
      const why = gstinProblem(payload.customerGstin);
      if (why) return { orderId: '', error: why };
    }
    if (payload.quotationId) {
      // Converting a quotation is a sale: only somebody logged in (signed cookie) may do it.
      const role = await currentRole();
      if (!role) return { orderId: '', error: 'Please log out and log in again, then convert the quotation.' };
      payload = { ...payload, actor: role };
    }
    const result = await dbStore.submitOrder({ ...payload, createdBy: sessionNow });
    // A retried bill that was already saved must not count the coupon twice. With the updated
    // database the sale itself counted the coupon (once, same transaction); older databases count it here.
    if (!result.duplicate && !result.couponRecorded) await recordCouponUse(payload.couponCode);
    return result;
  } catch (e) {
    console.error('submitOrder failed:', e);
    return { orderId: '', error: (e as Error)?.message || String(e) };
  }
}

export async function removeOrder(id: string, actor?: string | null): Promise<{ error?: string }> {
  // Only admin may delete bills (including outstanding credits). Checked here on the server from the
  // signed login cookie, so hiding the button is not the only guard.
  const role = await currentRole();
  if (role !== "admin") {
    return {
      error: role === "staff"
        ? "Only admin can delete bills. Staff can view outstanding credits but not delete them."
        : "Please log out and log in again as admin to delete bills.",
    };
  }
  try {
    await dbStore.deleteOrder(id, actor || role);
    return {};
  } catch (e) {
    return { error: (e as Error)?.message || 'The database rejected the delete.' };
  }
}

/**
 * Part or full payment of an outstanding credit bill (admin and staff). The bill keeps its invoice
 * number; it closes by itself when nothing is left to pay.
 */
export async function recordCreditPayment(orderId: string, payment: SettlementPayment): Promise<{ order?: any; error?: string }> {
  const role = await currentRole();
  if (!role) return { error: LOGIN_AGAIN };
  if (role === "sales") return { error: "A Sales login can view credit bills but not collect their payments. Ask admin or staff." };
  try {
    return { order: serialize(await dbStore.recordCreditPayment(orderId, payment, role)) };
  } catch (e) {
    return { error: (e as Error)?.message || "The payment could not be saved." };
  }
}

export async function updateCreditDueDate(orderId: string, dueDate: string): Promise<void> {
  await assertNotSales();
  return await dbStore.updateCreditDueDate(orderId, dueDate);
}

// Expenses
export async function fetchExpenses(): Promise<Expense[]> {
  const role = await assertLoggedIn();
  const rows = await dbStore.listExpenses();
  // Sales sees the same totals in Analytics, but not what the money was spent on: amount and date only.
  if (role === "sales") {
    return rows.map((e, i) => ({
      id: `total-${i}`,
      title: "",
      category: "",
      amount: Number(e.amount) || 0,
      payment_mode: "",
      notes: null,
      expense_date: serialize(e.expense_date),
      created_at: "",
    }) as unknown as Expense);
  }
  return serialize(rows);
}

export async function createExpense(data: {
  id?: string;
  title: string;
  category: string;
  amount: number;
  payment_mode: string;
  notes: string | null;
  expense_date: string;
}): Promise<Expense> {
  await assertNotSales();
  return serialize(await dbStore.addExpense(data));
}

export async function editExpense(id: string, data: Partial<Expense>): Promise<Expense | null> {
  await assertNotSales();
  return serialize(await dbStore.updateExpense(id, data));
}

export async function removeExpense(id: string): Promise<void> {
  await assertNotSales();
  return await dbStore.deleteExpense(id);
}

// Advance Orders (partial-payment holds)
export async function fetchAdvanceOrders(): Promise<AdvanceOrderWithRelations[]> {
  await assertLoggedIn();
  return serialize(await dbStore.listAdvanceOrders());
}

export async function fetchAdvanceOrderById(id: string): Promise<AdvanceOrderWithRelations | null> {
  await assertLoggedIn();
  return serialize(await dbStore.getAdvanceOrder(id));
}

export async function createAdvanceOrder(payload: {
  /** One id per save attempt: a retry returns the same advance order instead of a second one. */
  clientRef: string;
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
  taxMode?: 'exclusive' | 'inclusive';
  manualDiscountAmount?: number;
  couponDiscountAmount?: number;
  couponCode?: string | null;
  depositSplitCash?: number;
  depositSplitGpay?: number;
  deliveryFee?: number;
  saleType?: 'RETAIL' | 'WHOLESALE' | null;
  customerGstin?: string | null;
  /** Made from this quotation: it is marked Converted (to this advance) as part of saving. */
  quotationId?: string | null;
  items: {
    product_id: string | null;
    snapshot_name: string;
    snapshot_desc: string | null;
    snapshot_price: number;
    quantity: number;
    stock_item_id?: string | null;
    sell_type?: 'LOOSE' | 'PACKAGED' | null;
    unit?: string | null;
    price_tier_id?: string | null;
    tier_qty_base?: number | null;
    image_url?: string | null;
    gst_rate?: number | null;
    tax_mode?: string | null;
    hsn_code?: string | null;
    price_type?: string | null;
  }[];
}): Promise<{ advanceOrderId: string; error?: string; quotationError?: string }> {
  const fail = (error: string) => ({ advanceOrderId: '', error });
  const role = await currentRole();
  if (!role) return fail(LOGIN_AGAIN);
  if (payload.customerGstin) {
    const why = gstinProblem(payload.customerGstin);
    if (why) return fail(why);
  }
  try {
    const { quotationId, ...advance } = payload;
    const result = await dbStore.createAdvanceOrder({ ...advance, actor: role }, async () => {
      // Checked on the server too, so an expired or used-up coupon cannot slip through from the browser.
      if (!payload.couponCode) return;
      const check = await validateCoupon(payload.couponCode, Number(payload.subtotal) || 0, payload.customerPhone || undefined);
      if (!check.data) throw new Error(`Coupon not applied: ${check.error}`);
    });
    // With the updated database the coupon was counted while saving (once, same transaction).
    if (!result.duplicate && !result.couponRecorded) await recordCouponUse(payload.couponCode);
    // Also on a retry (duplicate): the quotation must end up Converted to this advance either way.
    if (quotationId) {
      const conv = await convertQuotationTo(quotationId, result.advanceOrderId, role);
      if (!conv.success) return { advanceOrderId: result.advanceOrderId, quotationError: conv.error };
    }
    return { advanceOrderId: result.advanceOrderId };
  } catch (e) {
    console.error('createAdvanceOrder failed:', e);
    return fail((e as Error)?.message || 'The advance order could not be saved.');
  }
}

export async function setAdvanceOrderStatus(id: string, status: AdvanceOrderStatus): Promise<void> {
  await assertLoggedIn();
  // Completed only comes from receiving the balance, which makes the final bill and takes the stock.
  if (status === 'COMPLETED') throw new Error('Use Receive balance to complete an advance order.');
  // Freeze: a Completed order can never move to another status.
  if (isSupabaseConfigured) {
    const isUuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const q = supabase.from('advance_orders').select('status');
    const { data } = await (isUuidLike ? q.or(`id.eq.${id},deposit_id.eq.${id}`) : q.eq('deposit_id', id)).limit(1);
    if (String(data?.[0]?.status || '').toLowerCase() === 'completed') {
      throw new Error('Completed orders are locked and cannot be changed.');
    }
  }
  return await dbStore.updateAdvanceOrderStatus(id, status);
}

/** Changes the expected delivery date (YYYY-MM-DD) of an advance order. */
export async function setAdvanceDeliveryDate(id: string, date: string): Promise<{ success: boolean; error?: string }> {
  if (!(await currentRole())) return { success: false, error: LOGIN_AGAIN };
  if (!isSupabaseConfigured) return { success: false, error: "Database not connected" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { success: false, error: "Pick a valid date" };
  const isUuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  const q = supabase.from("advance_orders").update({ expected_delivery_date: date });
  const { error } = await (isUuidLike ? q.or(`id.eq.${id},deposit_id.eq.${id}`) : q.eq("deposit_id", id));
  if (error) return { success: false, error: error.message };
  // Keep the mirrored row in orders in step (best effort; older databases may not have the column).
  try {
    await supabase.from("orders").update({ delivery_date: date }).eq("invoice_no", id);
  } catch {
    // ignore
  }
  return { success: true };
}

export async function cancelAdvanceOrder(id: string): Promise<void> {
  await assertLoggedIn();
  return await dbStore.cancelAdvanceOrder(id);
}

export async function removeAdvanceOrder(id: string): Promise<void> {
  // Same rule as bills: only admin deletes.
  const role = await assertLoggedIn();
  if (role !== "admin") throw new Error("Only admin can delete advance orders.");
  return await dbStore.deleteAdvanceOrder(id, role);
}

export async function finalizeAdvanceOrder(payload: {
  advanceOrderId: string;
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
}): Promise<{ orderId: string; error?: string }> {
  const role = await currentRole();
  if (!role) return { orderId: '', error: LOGIN_AGAIN };
  try {
    return await dbStore.finalizeAdvanceOrder({ ...payload, actor: role });
  } catch (e: any) {
    console.error('finalizeAdvanceOrder failed:', e);
    return { orderId: '', error: e?.message || String(e) };
  }
}

// Coupon validation & management
export async function checkCoupon(code: string, subtotal: number, customerPhone?: string) {
  return await validateCoupon(code, subtotal, customerPhone);
}

const COUPON_MIGRATION_HINT =
  'Coupon sharing needs a database update: run supabase_coupon_sharing_migration.sql in Supabase.';

const friendlyCouponError = (err: any, fallback: string) => {
  const msg = String(err?.message || '');
  if (/sent_only|sent_phones|sent_count/.test(msg)) return COUPON_MIGRATION_HINT;
  return msg || fallback;
};

/** Counts one redemption of a coupon (called after a bill is saved). Never throws. */
async function recordCouponUse(code?: string | null) {
  const clean = (code || '').trim();
  if (!clean || !isSupabaseConfigured) return;
  try {
    const { data } = await supabase.from('coupons').select('id, usage_count').ilike('code', clean).limit(1);
    const row = data?.[0];
    if (!row) return;
    // Only if nobody else counted a use in between (no lost or doubled counts).
    const before = Number(row.usage_count || 0);
    await supabase.from('coupons').update({ usage_count: before + 1 }).eq('id', row.id).eq('usage_count', before);
  } catch (err) {
    console.error('Failed to record coupon use:', err);
  }
}

/** Logs a WhatsApp send. With a phone, the number is remembered for "sent only" coupons. */
export async function recordCouponSent(id: number, phone?: string | null) {
  await assertNotSales();
  if (!isSupabaseConfigured) return { success: false, error: 'Database not configured' };
  try {
    const { data, error } = await supabase.from('coupons').select('sent_phones, sent_count').eq('id', id).single();
    if (error) throw error;
    const phones: string[] = Array.isArray(data?.sent_phones) ? data.sent_phones : [];
    const digits = (phone || '').replace(/\D/g, '').slice(-10);
    const nextPhones = digits && !phones.includes(digits) ? [...phones, digits] : phones;
    const { error: upErr } = await supabase
      .from('coupons')
      .update({ sent_phones: nextPhones, sent_count: Number(data?.sent_count || 0) + 1 })
      .eq('id', id);
    if (upErr) throw upErr;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: friendlyCouponError(err, 'Failed to record send') };
  }
}

export async function fetchCoupons() {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase
      .from('coupons')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return serialize(data || []);
  } catch (err) {
    console.error('Failed to fetch coupons:', err);
    return [];
  }
}

export async function saveCoupon(payload: {
  id?: number | null;
  code: string;
  percentage: number;
  expiry_date?: string | null;
  usage_limit?: number | null;
  min_order_value?: number;
  is_active?: boolean;
  sent_only?: boolean;
}) {
  await assertNotSales();
  if (!isSupabaseConfigured) return { success: false, error: 'Database not configured' };
  try {
    const dataPayload: any = {
      percentage: Number(payload.percentage) || 0,
      expiry_date: payload.expiry_date || null,
      usage_limit: payload.usage_limit ? Number(payload.usage_limit) : null,
      min_order_value: Number(payload.min_order_value) || 0,
    };
    // Only send the column when it matters, so the screen still works before the migration runs.
    if (payload.sent_only || payload.id) dataPayload.sent_only = !!payload.sent_only;

    if (payload.id) {
      if (typeof payload.is_active === 'boolean') dataPayload.is_active = payload.is_active;
      const { error } = await supabase.from('coupons').update(dataPayload).eq('id', payload.id);
      if (error) throw error;
      return { success: true };
    } else {
      dataPayload.code = payload.code.toUpperCase().trim();
      dataPayload.is_active = true;
      const { error } = await supabase.from('coupons').insert(dataPayload);
      if (error) throw error;
      return { success: true };
    }
  } catch (err: any) {
    return { success: false, error: friendlyCouponError(err, 'Failed to save coupon') };
  }
}

export async function deleteCoupon(id: number) {
  await assertNotSales();
  if (!isSupabaseConfigured) return { success: false, error: 'Database not configured' };
  try {
    const { error } = await supabase.from('coupons').delete().eq('id', id);
    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to delete coupon' };
  }
}

export async function toggleCouponActive(id: number, currentStatus: boolean) {
  await assertNotSales();
  if (!isSupabaseConfigured) return { success: false, error: 'Database not configured' };
  try {
    const { error } = await supabase.from('coupons').update({ is_active: !currentStatus }).eq('id', id);
    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to toggle coupon' };
  }
}

// Store settings
export async function fetchStoreSettings() {
  if (!isSupabaseConfigured) return null;
  try {
    const { data } = await supabase.from('store_settings').select('*').limit(1).single();
    if (data) {
      delete (data as any).admin_passcode_hash;
      delete (data as any).staff_passcode_hash;
    }
    return serialize(data);
  } catch {
    return null;
  }
}

export async function saveStoreSettings(settings: {
  name: string;
  ownerName: string;
  businessType: string;
  phone: string;
  shopContact: string;
  email: string;
  address: string;
  instagramId: string;
  logoUrl?: string;
  upiId?: string;
  upiPayeeName?: string;
  gpayNumber?: string;
  upiMessage?: string;
}) {
  {
    const blocked = await salesBlocked();
    if (blocked) return { success: false, error: blocked };
  }
  if (!isSupabaseConfigured) return { success: false, error: 'Database not connected' };
  try {
    const payload = {
      name: settings.name,
      owner_name: settings.ownerName,
      business_type: settings.businessType,
      phone: settings.phone,
      shop_contact: settings.shopContact,
      email: settings.email,
      address: settings.address,
      instagram_id: settings.instagramId,
      logo_url: settings.logoUrl || '/logo.png',
      card_color: '#002A9A', // the app is always Akshaya blue
      upi_id: (settings.upiId || '').trim(),
      upi_payee_name: (settings.upiPayeeName || '').trim(),
      gpay_number: (settings.gpayNumber || '').trim(),
      upi_message: settings.upiMessage || null,
      updated_at: new Date().toISOString(),
    };

    const { error } = await supabase.from('store_settings').upsert({ id: 1, ...payload });
    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to save settings' };
  }
}


// ── Quotations ───────────────────────────────────────────────────────────────
// Reading and saving need somebody logged in: admin, staff or sales
// (checked here from the signed login cookie, and the database re-checks every value).

export async function fetchQuotations(): Promise<{ quotations: Quotation[]; error?: string }> {
  if (!(await currentRole())) return { quotations: [], error: LOGIN_AGAIN };
  try {
    return { quotations: serialize(await listQuotations()) };
  } catch (e) {
    return { quotations: [], error: (e as Error)?.message || String(e) };
  }
}

export async function fetchQuotation(id: string): Promise<Quotation | null> {
  if (!(await currentRole())) return null;
  try {
    return serialize(await getQuotation(id));
  } catch {
    return null;
  }
}

export async function saveQuotation(input: QuotationInput): Promise<{ quotation?: Quotation; error?: string }> {
  const role = await currentRole();
  if (!role) return { error: "Please log out and log in again, then save the quotation." };
  try {
    return { quotation: serialize(await storeSaveQuotation(input, role)) };
  } catch (e) {
    return { error: (e as Error)?.message || String(e) };
  }
}

/**
 * A quotation turned into an advance order: mark it CONVERTED with the advance's INV number.
 * (Bills and credit bills are converted by the sale itself.) An already converted quotation is left alone.
 */
export async function markQuotationConverted(quotationId: string, invoiceNo: string): Promise<{ success: boolean; error?: string }> {
  const role = await currentRole();
  if (!role) return { success: false, error: "Please log out and log in again." };
  return convertQuotationTo(quotationId, invoiceNo, role);
}

/** Marks a quotation Converted to a bill / advance number (an already converted one is left as it is). */
async function convertQuotationTo(quotationId: string, invoiceNo: string, actor: string | null): Promise<{ success: boolean; error?: string }> {
  if (!isSupabaseConfigured || !quotationId || !invoiceNo) return { success: false, error: "Nothing to update" };
  try {
    // The app may only read quotations: the database function checks the number and makes the change.
    const { error } = await supabase.rpc("akshaya_mark_quotation_converted", {
      p_quotation_id: quotationId,
      p_invoice_no: invoiceNo,
      p_actor: actor,
    });
    if (error) {
      if (/akshaya_mark_quotation_converted|schema cache|PGRST202/i.test(error.message || "") || error.code === "PGRST202")
        return { success: false, error: "Run supabase_migrations/2026-12-30_quotation_to_advance.sql in Supabase, then try again." };
      return { success: false, error: friendlyQuotationError(error) };
    }
    return { success: true };
  } catch (e) {
    return { success: false, error: (e as Error)?.message || String(e) };
  }
}

/** The next invoice number, as a preview only (the real number is given when the sale is saved). */
export async function previewNextInvoiceNo(): Promise<string | null> {
  try {
    const { peekNextInvoiceNo } = await import("@/lib/dbStore");
    return await peekNextInvoiceNo();
  } catch {
    return null;
  }
}
