import type { SellType, Unit } from './inventory';

export type Category = {
  id: string;
  name: string;
  created_at: string;
  is_active?: boolean;
  sort_order?: number;
};

export type Product = {
  id: string;
  name: string;
  description: string | null;
  category: string;
  /** The product's GST % (editable per bill line). null = not set yet: billing uses the shop default. */
  gst_rate: number | null;
  /** GST Inclusive (price already has GST) or Exclusive (GST added on top). null = shop default. */
  gst_mode?: 'inclusive' | 'exclusive' | null;
  hsn_code: string | null; // HSN code (goods classification) shown on GST invoices; not the product ID
  selling_price: number; // GST-inclusive catalog price
  created_at: string;

  // Extended inventory fields
  sku?: string;
  barcode?: string | null;
  stock_quantity?: number;
  low_stock_alert?: number;
  purchase_price?: number;
  price?: number;
  offer_price?: number | null;
  unit?: string;
  unit_label?: string;
  item_type?: 'product' | 'service';
  is_active?: boolean;
  image_url?: string | null;

  // Extra catalog details
  name_ta?: string | null; // Tamil name
  variants?: ProductVariant[]; // selling options (Loose / package sizes) from product_stock_items
  show_in_billing?: boolean; // false hides it from the billing panel (still listed in Inventory)
};

/**
 * One selling option of a product (a row of product_stock_items): "Loose", or one
 * package size such as "100 g Packet". Stock and alert levels are in display units:
 * LOOSE in its `unit` (9.9 for 9.9 kg), PACKAGED in packs. The exact stored amounts
 * (mg / ml / packs) are in stockBase / lowStockBase.
 */
export type ProductVariant = {
  id: string;
  name: string; // display label: "Loose", "100 g Packet"
  price: number | null; // LOOSE: per unit (₹700 per kg). PACKAGED: per pack.
  cost: number | null;
  stock: number;
  barcode?: string | null; // PACKAGED only; never on a loose option
  lowStockAlert?: number | null;
  sellType?: SellType;
  unit?: Unit;
  packSize?: number | null;
  packType?: string | null;
  label?: string | null; // custom display name, if the admin gave one
  stockBase?: number;
  lowStockBase?: number;
  showInBilling?: boolean;
  /** LOOSE only: PER_UNIT = ₹ per kg / L for any weight; FIXED = a price for each set quantity. */
  pricingMode?: PricingMode;
  priceTiers?: PriceTier[];
  /** Wholesale price per pack (PACKAGED) or per unit (old per-kg LOOSE). null = none set. */
  wholesalePrice?: number | null;
  /** FIXED loose: wholesale quantity -> price rows, set independently of the retail rows. */
  wholesaleTiers?: PriceTier[];
  /** Photo of this option (a package size, or the loose item); a public Storage link. */
  imageUrl?: string | null;
};

export type PricingMode = 'PER_UNIT' | 'FIXED';

/** One fixed quantity -> price of a loose item (quantity in base units: mg / ml). */
export type PriceTier = { id: string; qtyBase: number; price: number; imageUrl?: string | null };

export type Customer = {
  id: string;
  name: string;
  phone: string;
  address: string | null;
  created_at: string;
};

export type PaymentMode = 'CASH' | 'GPAY' | 'SPLIT' | 'CREDIT';

export type OrderRow = {
  id: string;
  customer_id: string;
  source: 'ONLINE' | 'OFFLINE';
  status: 'COMPLETED' | 'PENDING';
  is_gst: boolean; // true = GST invoice, false = non-GST bill
  subtotal: number; // GST-inclusive (line price × qty)
  discount_type: 'PERCENT' | 'FIXED';
  discount_value: number;
  discount_amount: number;
  gst_percentage: number;
  gst_amount: number; // GST inside subtotal-discount (derived)
  delivery_fee: number;
  grand_total: number; // = subtotal - discount + delivery
  cash_received: number; // total amount tendered (cash for CASH, gpay amount for GPAY, cash+gpay for SPLIT)
  split_cash: number; // cash portion when payment_mode = SPLIT
  split_gpay: number; // gpay portion when payment_mode = SPLIT
  payment_mode: PaymentMode;
  bill_date: string;
  created_at: string;
  invoice_no?: string;
  total?: number;
  amount_paid?: number;
  balance_due?: number;
  payment_method?: string;
  due_date?: string | null;
  coupon_code?: string | null;
  remarks?: string | null;
  reference_number?: string | null;
  quotation_no?: string | null;
  sale_type?: 'RETAIL' | 'WHOLESALE' | null;
  customer_gstin?: string | null;
  is_credit?: boolean;
  credit_status?: 'outstanding' | 'paid' | null;
  credit_due_date?: string | null;
  credit_paid_at?: string | null;
  is_advance?: boolean;
  order_type?: string;
};

export type OrderItemRow = {
  id: string;
  order_id: string;
  product_id: string | null;
  snapshot_name: string;
  snapshot_price: number;
  quantity: number;
  unit?: string | null;
  sell_type?: SellType | null;
  stock_item_id?: string | null;
  price_tier_id?: string | null;
  tier_qty_base?: number | null;
  image_url?: string | null;
  gst_rate?: number | null;
  tax_mode?: string | null;
  hsn_code?: string | null;
  price_type?: string | null;
};

export type OrderWithRelations = OrderRow & {
  customer_name: string;
  customerName?: string;
  customer_phone: string;
  customerPhone?: string;
  phone?: string;
  customer_address: string | null;
  customerAddress?: string | null;
  items: OrderItemRow[];
};

export type Expense = {
  id: string;
  title: string;
  category: string;
  amount: number;
  payment_mode: string; // CASH | UPI | CARD | BANK | OTHER
  notes: string | null;
  expense_date: string;
  created_at: string;
};

export type AdvanceOrderStatus = 'PENDING' | 'READY' | 'COMPLETED' | 'CANCELLED';

export type AdvanceOrderRow = {
  id: string;
  customer_id: string;
  status: AdvanceOrderStatus;
  subtotal: number;
  total_amount: number;
  total?: number;
  grand_total?: number;
  deposit_amount: number;
  deposit_payment_mode: PaymentMode;
  delivery_date: string | null;
  notes: string | null;
  is_gst?: boolean;
  gst_percentage?: number;
  gst_amount?: number;
  discount_amount?: number;
  discount_type?: string;
  discount_value?: number;
  delivery_fee?: number;
  amount_paid?: number;
  balance_due?: number;
  remaining_balance?: number;
  finalized_order_id: string | null;
  finalized_at: string | null;
  cancelled_at: string | null;
  created_at: string;
};

export type AdvanceOrderItemRow = {
  id: string;
  advance_order_id: string;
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
  gst_rate?: number | null;
  tax_mode?: string | null;
  hsn_code?: string | null;
  price_type?: string | null;
};

export type AdvanceOrderWithRelations = AdvanceOrderRow & {
  customer_name: string;
  customer_phone: string;
  customer_address: string | null;
  items: AdvanceOrderItemRow[];
};

export type CartItem = {
  id: string;
  product_id: string | null;
  name: string;
  desc: string;
  price: number;
  qty: number; // LOOSE: in `unit` (0.1 with unit "kg" = 100 g). PACKAGED: packs.
  sku?: string;
  unit?: string;
  stock_item_id?: string | null;
  sell_type?: SellType | null;
  /** Fixed-price loose line: which set quantity, and its size in base units (mg / ml). qty = how many. */
  price_tier_id?: string | null;
  tier_qty_base?: number | null;
  /** Photo of this exact variant when the line was billed (kept with the bill so invoices show it). */
  image_url?: string | null;
  /** This line's GST rate (%) and whether its price includes GST. */
  gst_rate?: number | null;
  tax_mode?: 'inclusive' | 'exclusive' | null;
  hsn_code?: string | null;
  /** Which price list the line's price came from (RETAIL / WHOLESALE). */
  price_type?: 'RETAIL' | 'WHOLESALE' | null;
};

/** A selling option as the product form sends it (amounts in base units: mg / ml / packs). */
export type StockItemInput = {
  id?: string; // existing option; omit for a new one
  sell_type: SellType;
  unit: Unit;
  pack_size?: number | null;
  pack_type?: string | null;
  label?: string | null;
  cost_price: number;
  selling_price: number;
  low_stock_qty: number;
  opening_qty?: number; // new options only
  show_in_billing?: boolean;
  sort_order?: number;
  pricing_mode?: PricingMode;
  price_tiers?: { qty_base: number; price: number; image_url?: string | null }[];
  /** Wholesale price per pack / per unit (null = none). */
  wholesale_price?: number | null;
  /** FIXED loose: wholesale quantity -> price rows. */
  wholesale_tiers?: { qty_base: number; price: number; image_url?: string | null }[];
  /** Omitted = keep the saved photo; null = remove it. */
  image_url?: string | null;
};

export type StockAdjustType = 'PURCHASE' | 'CUSTOMER_RETURN' | 'SUPPLIER_RETURN' | 'DAMAGE' | 'CORRECTION';
