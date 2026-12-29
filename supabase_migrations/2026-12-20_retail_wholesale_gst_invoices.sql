-- ============================================================================
-- AKSHAYA PRODUCTS - RETAIL / WHOLESALE, ITEM GST, INVOICE NUMBERS, SALES LOGIN
-- 2026-12-20   (run AFTER 2026-12-19_coupons_quotations.sql)
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again. ADDITIVE: no table or column is dropped, no product, bill, stock,
-- quotation or log row is changed or deleted. Old bills keep their numbers and totals.
--
-- BEFORE RUNNING ON A DATABASE WITH REAL DATA: take a backup first.
--
-- What it adds
--   P1. products: hsn_code, gst_rate, gst_mode (NULL = not set yet: billing uses the shop default)
--   P2. product_stock_items.wholesale_price      wholesale price of a pack (or per-kg loose item)
--   P3. product_price_tiers.price_type           RETAIL / WHOLESALE quantity-price rows, kept apart
--   P4. orders: sale_type, customer_gstin, client_ref     order_items: gst_rate, tax_mode, hsn_code,
--       price_type, taxable_amount, gst_amount
--   P5. quotations: sale_type, delivery_charge   quotation_items: same GST columns as bill lines
--       New quotation numbers are QT000001-style (6 digits); old QT00000001 numbers stay valid.
--   P6. invoice_counters + rnr_next_invoice_no(): INV-<year>-000001, one number per saved invoice,
--       taken inside the sale transaction (row-locked: two counters never get the same number,
--       a failed sale gives its number back). Quotations and advance deposits never take one.
--   P7. rnr_bill_calc(): item-level GST totals (same rules as lib/gst.ts)
--   P8. rnr_record_sale(): numbers the invoice, checks every line's GST and the bill totals,
--       saves each line's GST. Retry-safe by client_ref.
--   P9. rnr_save_stock_items(): saves retail AND wholesale prices.
--   P10. rnr_save_quotation(): item GST, delivery charges, Retail / Wholesale.
--   P11. store_settings.sales_passcode_hash (Sales login; empty = the server default applies)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- P1. Product HSN + GST
-- ----------------------------------------------------------------------------
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS hsn_code TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5,2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS gst_mode TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_gst_rate_ok') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_gst_rate_ok CHECK (gst_rate IS NULL OR (gst_rate >= 0 AND gst_rate <= 100));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_gst_mode_ok') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_gst_mode_ok CHECK (gst_mode IS NULL OR gst_mode IN ('inclusive', 'exclusive'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_hsn_ok') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_hsn_ok CHECK (hsn_code IS NULL OR hsn_code ~ '^[0-9]{2,8}$');
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- P2 + P3. Wholesale prices
-- ----------------------------------------------------------------------------
ALTER TABLE public.product_stock_items ADD COLUMN IF NOT EXISTS wholesale_price NUMERIC(12,2);
ALTER TABLE public.product_price_tiers ADD COLUMN IF NOT EXISTS price_type TEXT NOT NULL DEFAULT 'RETAIL';
DO $$
DECLARE v_con TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'psi_wholesale_price_ok') THEN
    ALTER TABLE public.product_stock_items ADD CONSTRAINT psi_wholesale_price_ok CHECK (wholesale_price IS NULL OR wholesale_price > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ppt_price_type_ok') THEN
    ALTER TABLE public.product_price_tiers ADD CONSTRAINT ppt_price_type_ok CHECK (price_type IN ('RETAIL', 'WHOLESALE'));
  END IF;
  -- One price per quantity PER selling type (the old rule was one per quantity).
  FOR v_con IN
    SELECT c.conname FROM pg_constraint c
    WHERE c.conrelid = 'public.product_price_tiers'::regclass AND c.contype = 'u'
      AND (SELECT array_agg(a.attname::TEXT ORDER BY a.attname) FROM pg_attribute a
           WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) = ARRAY['qty_base', 'stock_item_id']
  LOOP
    EXECUTE format('ALTER TABLE public.product_price_tiers DROP CONSTRAINT %I', v_con);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ppt_item_type_qty_key') THEN
    ALTER TABLE public.product_price_tiers ADD CONSTRAINT ppt_item_type_qty_key UNIQUE (stock_item_id, price_type, qty_base);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- P4. Bills: selling type, customer GSTIN, retry key, GST per line
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS sale_type TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_gstin TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS client_ref TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_client_ref ON public.orders (client_ref) WHERE client_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_invoice_no ON public.orders (invoice_no);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_sale_type_ok') THEN
    ALTER TABLE public.orders ADD CONSTRAINT orders_sale_type_ok CHECK (sale_type IS NULL OR sale_type IN ('RETAIL', 'WHOLESALE'));
  END IF;
END $$;

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5,2);
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS tax_mode TEXT;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS hsn_code TEXT;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS price_type TEXT;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(12,2);
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(12,2);

-- ----------------------------------------------------------------------------
-- P5. Quotations: Retail / Wholesale, delivery charges, GST per line, 6-digit numbers
-- ----------------------------------------------------------------------------
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS sale_type TEXT NOT NULL DEFAULT 'RETAIL';
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS delivery_charge NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.quotation_items ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5,2);
ALTER TABLE public.quotation_items ADD COLUMN IF NOT EXISTS tax_mode TEXT;
ALTER TABLE public.quotation_items ADD COLUMN IF NOT EXISTS hsn_code TEXT;
ALTER TABLE public.quotation_items ADD COLUMN IF NOT EXISTS price_type TEXT;
ALTER TABLE public.quotation_items ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(12,2);
ALTER TABLE public.quotation_items ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(12,2);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotations_sale_type_ok') THEN
    ALTER TABLE public.quotations ADD CONSTRAINT quotations_sale_type_ok CHECK (sale_type IN ('RETAIL', 'WHOLESALE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotations_delivery_ok') THEN
    ALTER TABLE public.quotations ADD CONSTRAINT quotations_delivery_ok CHECK (delivery_charge >= 0);
  END IF;
  -- Items now carry their own rates (any rate 0 - 100); the header rate is only a summary.
  ALTER TABLE public.quotations DROP CONSTRAINT IF EXISTS quotations_gst_ok;
  ALTER TABLE public.quotations ADD CONSTRAINT quotations_gst_ok CHECK (gst_percentage >= 0 AND gst_percentage <= 100);
  -- QT000001 (6 digits) from now on; the QT00000001 numbers already given out stay valid.
  ALTER TABLE public.quotations DROP CONSTRAINT IF EXISTS quotations_no_format;
  ALTER TABLE public.quotations ADD CONSTRAINT quotations_no_format CHECK (quotation_no ~ '^QT[0-9]{6,}$');
END $$;
-- The quotation sequence continues where it is (never reused); only the padding changes.
ALTER TABLE public.quotations ALTER COLUMN quotation_no SET DEFAULT ('QT' || lpad(nextval('public.quotation_no_seq')::TEXT, 6, '0'));

-- ----------------------------------------------------------------------------
-- P6. Invoice numbers: INV-<year>-000001, one counter per year
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invoice_counters (
  year       INTEGER PRIMARY KEY,
  last_no    BIGINT NOT NULL DEFAULT 0 CHECK (last_no >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.invoice_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_counters FROM anon, authenticated;
GRANT SELECT ON public.invoice_counters TO anon, authenticated;
DROP POLICY IF EXISTS "Read invoice counters" ON public.invoice_counters;
CREATE POLICY "Read invoice counters" ON public.invoice_counters FOR SELECT TO anon, authenticated USING (true);

-- Takes the next number. Only called inside the sale transaction: the counter row stays locked
-- until the sale commits (a second counter waits), and a failed sale rolls the number back.
CREATE OR REPLACE FUNCTION public.rnr_next_invoice_no()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year INTEGER := EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kolkata'))::INTEGER;  -- the shop's year
  v_no   BIGINT;
  v_inv  TEXT;
BEGIN
  LOOP
    INSERT INTO public.invoice_counters (year, last_no) VALUES (v_year, 1)
    ON CONFLICT (year) DO UPDATE SET last_no = public.invoice_counters.last_no + 1, updated_at = NOW()
    RETURNING last_no INTO v_no;
    v_inv := 'INV-' || v_year::TEXT || '-' || lpad(v_no::TEXT, 6, '0');
    -- Never hand out a number an older bill already has.
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE invoice_no = v_inv);
  END LOOP;
  RETURN v_inv;
END;
$$;

-- What the next invoice will probably be called (shown in Billing; takes nothing).
CREATE OR REPLACE FUNCTION public.rnr_peek_invoice_no()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT 'INV-' || y::TEXT || '-' || lpad((COALESCE((SELECT last_no FROM public.invoice_counters WHERE year = y), 0) + 1)::TEXT, 6, '0')
  FROM (SELECT EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kolkata'))::INTEGER AS y) t;
$$;

-- ----------------------------------------------------------------------------
-- P7. Item-level GST totals (same rules as lib/gst.ts)
--   p_items: [{ base_price | rate | price, quantity | qty, gst_rate, tax_mode }]
--   Discount comes off before GST, shared over the lines by amount. Delivery is never taxed.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_bill_calc(p_items JSONB, p_discount NUMERIC, p_delivery NUMERIC)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_line   JSONB;
  v_gross  NUMERIC[] := ARRAY[]::NUMERIC[];
  v_g      NUMERIC;
  v_sub    NUMERIC := 0;
  v_disc   NUMERIC;
  v_del    NUMERIC := GREATEST(0, round(COALESCE(p_delivery, 0) * 100));
  v_cumg   NUMERIC := 0;
  v_cums   NUMERIC := 0;
  v_cum    NUMERIC;
  v_d      NUMERIC;
  v_net    NUMERIC;
  v_bp     NUMERIC;
  v_mode   TEXT;
  v_tax    NUMERIC;
  v_gst    NUMERIC;
  v_i      INTEGER := 0;
  v_lines  JSONB := '[]'::jsonb;
  v_ttax   NUMERIC := 0;
  v_tgst   NUMERIC := 0;
BEGIN
  FOR v_line IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) LOOP
    v_g := round(round(COALESCE(NULLIF(v_line->>'base_price', ''), NULLIF(v_line->>'rate', ''), NULLIF(v_line->>'price', ''), '0')::NUMERIC * 100)
                 * round(COALESCE(NULLIF(v_line->>'quantity', ''), NULLIF(v_line->>'qty', ''), '0')::NUMERIC * 1000) / 1000);
    v_g := GREATEST(0, v_g);
    v_gross := v_gross || v_g;
    v_sub := v_sub + v_g;
  END LOOP;
  v_disc := LEAST(v_sub, GREATEST(0, round(COALESCE(p_discount, 0) * 100)));

  FOR v_line IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) LOOP
    v_i := v_i + 1;
    v_cumg := v_cumg + v_gross[v_i];
    v_cum := CASE WHEN v_sub > 0 THEN round(v_disc * v_cumg / v_sub) ELSE 0 END;
    v_d := v_cum - v_cums;
    v_cums := v_cum;
    v_net := v_gross[v_i] - v_d;
    v_bp := GREATEST(0, round(COALESCE(NULLIF(v_line->>'gst_rate', ''), '0')::NUMERIC * 100));
    v_mode := CASE WHEN lower(COALESCE(v_line->>'tax_mode', '')) = 'exclusive' THEN 'exclusive' ELSE 'inclusive' END;
    v_tax := v_net;
    v_gst := 0;
    IF v_bp > 0 AND v_net > 0 THEN
      IF v_mode = 'inclusive' THEN
        v_tax := round(v_net * 10000 / (10000 + v_bp));
        v_gst := v_net - v_tax;
      ELSE
        v_gst := round(v_net * v_bp / 10000);
      END IF;
    END IF;
    v_ttax := v_ttax + v_tax;
    v_tgst := v_tgst + v_gst;
    v_lines := v_lines || jsonb_build_object(
      'gross', round(v_gross[v_i] / 100, 2), 'discount', round(v_d / 100, 2), 'taxable', round(v_tax / 100, 2),
      'gst', round(v_gst / 100, 2), 'total', round((v_tax + v_gst) / 100, 2), 'rate', round(v_bp / 100, 2), 'mode', v_mode);
  END LOOP;

  RETURN jsonb_build_object(
    'subtotal', round(v_sub / 100, 2),
    'discount', round(v_disc / 100, 2),
    'taxable', round(v_ttax / 100, 2),
    'gst', round(v_tgst / 100, 2),
    'delivery', round(v_del / 100, 2),
    'grand_total', round((v_ttax + v_tgst + v_del) / 100, 2),
    'lines', v_lines
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- P8. Save a bill: number it, check GST + totals, take its stock off. All-or-nothing.
--   p_order.invoice_no : 'AUTO' (or empty) = take the next INV number now.
--                        An explicit number is still accepted (older app versions).
--   p_order.client_ref : retry key. The same client_ref never saves twice (returns the first bill).
--   p_order.tax_version = '2' : every line carries gst_rate + tax_mode; the totals are worked out
--                        here and the bill is refused if the browser's total differs.
--   p_items: [{ product_id?, stock_item_id?, sell_type?, name, quantity, unit, base_price,
--               line_total, price_tier_id?, gst_rate?, tax_mode?, hsn_code?, price_type? }]
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_record_sale(
  p_order JSONB,
  p_items JSONB,
  p_actor TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_given_inv TEXT := NULLIF(trim(COALESCE(p_order->>'invoice_no', '')), '');
  v_client    TEXT := NULLIF(trim(COALESCE(p_order->>'client_ref', '')), '');
  v_auto      BOOLEAN;
  v_invoice   TEXT;
  v_ord       JSONB := p_order;
  v_existing  public.orders;
  v_order     public.orders;
  v_cols      TEXT;
  v_line      JSONB;
  v_item      public.product_stock_items;
  v_tier      public.product_price_tiers;
  v_need      RECORD;
  v_after     NUMERIC;
  v_errors    TEXT[] := ARRAY[]::TEXT[];
  v_pname     TEXT;
  v_qty       NUMERIC;
  v_base      NUMERIC;
  v_total     NUMERIC;
  v_cost      NUMERIC;
  v_left      NUMERIC;
  v_oi        UUID;
  v_idx       INTEGER := 0;
  v_v2        BOOLEAN := COALESCE(p_order->>'tax_version', '') = '2';
  v_rate      NUMERIC;
  v_mode      TEXT;
  v_calc      JSONB;
  v_cline     JSONB;
  v_disc      NUMERIC;
  v_given     NUMERIC;
  v_sale_type TEXT;
  v_gstin     TEXT;
  v_items_out JSONB := '[]'::jsonb;
BEGIN
  v_auto := v_given_inv IS NULL OR upper(v_given_inv) = 'AUTO';
  IF v_auto AND v_client IS NULL THEN
    RAISE EXCEPTION 'INVALID_SALE: a bill reference is required';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_SALE: items must be a list';
  END IF;

  -- Serialise retries of the same bill, then return the first one if it was already saved.
  PERFORM pg_advisory_xact_lock(hashtext('rnr_sale:' || COALESCE(v_client, v_given_inv)));
  IF v_client IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.orders WHERE client_ref = v_client LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('order', to_jsonb(v_existing), 'duplicate', true);
    END IF;
  END IF;
  IF NOT v_auto THEN
    SELECT * INTO v_existing FROM public.orders WHERE invoice_no = v_given_inv LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('order', to_jsonb(v_existing), 'duplicate', true);
    END IF;
  END IF;

  -- Selling type + customer GSTIN (both optional on older app versions).
  v_sale_type := upper(COALESCE(NULLIF(p_order->>'sale_type', ''), 'RETAIL'));
  IF v_sale_type NOT IN ('RETAIL', 'WHOLESALE') THEN
    RAISE EXCEPTION 'INVALID_SALE: Selling type must be Retail or Wholesale.';
  END IF;
  v_gstin := NULLIF(upper(regexp_replace(COALESCE(p_order->>'customer_gstin', ''), '\s', '', 'g')), '');
  IF v_gstin IS NOT NULL AND v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN
    RAISE EXCEPTION 'INVALID_SALE: The customer GSTIN "%" is not a valid 15-character GSTIN.', v_gstin;
  END IF;
  v_ord := v_ord || jsonb_build_object('sale_type', v_sale_type, 'customer_gstin', v_gstin);

  CREATE TEMP TABLE IF NOT EXISTS rnr_sale_need (stock_item_id UUID PRIMARY KEY, need NUMERIC) ON COMMIT DROP;
  TRUNCATE rnr_sale_need;
  CREATE TEMP TABLE IF NOT EXISTS rnr_sale_left (stock_item_id UUID PRIMARY KEY, left_qty NUMERIC) ON COMMIT DROP;
  TRUNCATE rnr_sale_left;

  -- Work out what each selling option needs (base units), validating every line.
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE((v_line->>'quantity')::NUMERIC, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'INVALID_SALE: "%" needs a quantity greater than 0.', COALESCE(v_line->>'name', 'Item');
    END IF;
    IF COALESCE(NULLIF(v_line->>'base_price', '')::NUMERIC, 0) < 0 THEN
      RAISE EXCEPTION 'INVALID_SALE: "%" cannot have a negative price.', COALESCE(v_line->>'name', 'Item');
    END IF;
    IF v_v2 THEN
      BEGIN
        v_rate := NULLIF(v_line->>'gst_rate', '')::NUMERIC;
      EXCEPTION WHEN others THEN
        v_rate := -1;
      END;
      v_mode := lower(COALESCE(v_line->>'tax_mode', ''));
      IF v_rate IS NULL OR v_rate < 0 OR v_rate > 100 THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" needs a GST rate between 0 and 100%%.', COALESCE(v_line->>'name', 'Item');
      END IF;
      IF v_mode NOT IN ('inclusive', 'exclusive') THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" must be GST Inclusive or Exclusive.', COALESCE(v_line->>'name', 'Item');
      END IF;
      IF COALESCE(upper(NULLIF(v_line->>'price_type', '')), 'RETAIL') NOT IN ('RETAIL', 'WHOLESALE') THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" has an unknown price type.', COALESCE(v_line->>'name', 'Item');
      END IF;
    END IF;
    IF NULLIF(v_line->>'stock_item_id', '') IS NULL THEN
      CONTINUE; -- custom / free-text line: no stock to take
    END IF;
    SELECT * INTO v_item FROM public.product_stock_items WHERE id = (v_line->>'stock_item_id')::UUID;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_SALE: "%" is no longer in inventory. Refresh billing and try again.', COALESCE(v_line->>'name', 'Item');
    END IF;
    IF v_item.sell_type = 'LOOSE' AND NULLIF(v_line->>'price_tier_id', '') IS NOT NULL THEN
      SELECT * INTO v_tier FROM public.product_price_tiers
      WHERE id = (v_line->>'price_tier_id')::UUID AND stock_item_id = v_item.id;
      IF NOT FOUND OR NOT v_tier.is_active THEN
        RAISE EXCEPTION 'INVALID_SALE: The fixed quantity chosen for "%" is no longer offered. Refresh billing and pick again.', COALESCE(v_line->>'name', 'Item');
      END IF;
      IF v_qty <> trunc(v_qty) THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" is sold in whole fixed quantities.', COALESCE(v_line->>'name', 'Item');
      END IF;
      v_base := round(v_qty * v_tier.qty_base, 3);
    ELSIF v_item.sell_type = 'LOOSE' THEN
      IF v_item.pricing_mode = 'FIXED' THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" is sold at fixed quantities; pick one of them.', COALESCE(v_line->>'name', 'Item');
      END IF;
      IF public.rnr_unit_measure(v_line->>'unit') IS DISTINCT FROM public.rnr_unit_measure(v_item.unit) THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" is sold by %, not by "%".', COALESCE(v_line->>'name', 'Item'),
          lower(public.rnr_unit_measure(v_item.unit)), COALESCE(v_line->>'unit', '?');
      END IF;
      v_base := round(v_qty * public.rnr_unit_factor(v_line->>'unit'), 3);
    ELSE
      IF v_qty <> trunc(v_qty) THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" is sold in whole packs.', COALESCE(v_line->>'name', 'Item');
      END IF;
      v_base := v_qty;
    END IF;
    INSERT INTO rnr_sale_need VALUES (v_item.id, v_base)
    ON CONFLICT (stock_item_id) DO UPDATE SET need = rnr_sale_need.need + EXCLUDED.need;
  END LOOP;

  -- Item-level GST: work the totals out here and refuse a bill whose total does not match.
  IF v_v2 THEN
    v_disc := COALESCE(NULLIF(p_order->'split_details'->>'manual_discount', '')::NUMERIC,
                       NULLIF(p_order->>'manual_discount_amount', '')::NUMERIC, 0)
            + COALESCE(NULLIF(p_order->'split_details'->>'coupon_discount', '')::NUMERIC, 0);
    v_calc := public.rnr_bill_calc(p_items, v_disc, COALESCE(NULLIF(p_order->>'delivery_charge', '')::NUMERIC, 0));
    v_given := COALESCE(NULLIF(p_order->>'total', '')::NUMERIC, NULLIF(p_order->>'grand_total', '')::NUMERIC, -1);
    IF abs(v_given - (v_calc->>'grand_total')::NUMERIC) > 0.005 THEN
      RAISE EXCEPTION 'INVALID_TOTALS: The bill total ₹% does not match the item prices, GST and discounts (₹%). Refresh billing and try again.',
        to_char(v_given, 'FM999999990.00'), to_char((v_calc->>'grand_total')::NUMERIC, 'FM999999990.00');
    END IF;
    v_ord := v_ord || jsonb_build_object(
      'subtotal', (v_calc->>'subtotal')::NUMERIC,
      'gst_amount', (v_calc->>'gst')::NUMERIC,
      'total_gst', (v_calc->>'gst')::NUMERIC,
      'gst_enabled', (v_calc->>'gst')::NUMERIC > 0,
      'discount_amount', (v_calc->>'discount')::NUMERIC
    );
  END IF;

  -- Lock in a fixed order (no deadlocks), then check everything before changing anything.
  FOR v_need IN SELECT n.stock_item_id, n.need FROM rnr_sale_need n ORDER BY n.stock_item_id LOOP
    SELECT * INTO v_item FROM public.product_stock_items WHERE id = v_need.stock_item_id FOR UPDATE;
    SELECT name INTO v_pname FROM public.products WHERE id = v_item.product_id;
    INSERT INTO rnr_sale_left VALUES (v_item.id, v_item.stock_qty);
    IF NOT v_item.is_active THEN
      v_errors := v_errors || format('%s (%s) is no longer sold', v_pname, COALESCE(v_item.label, lower(v_item.sell_type)));
    ELSIF v_item.stock_qty < v_need.need THEN
      v_errors := v_errors || format('%s – %s: needs %s, only %s in stock',
        v_pname,
        COALESCE(v_item.label, CASE WHEN v_item.sell_type = 'LOOSE' THEN 'Loose' ELSE trim(to_char(v_item.pack_size, 'FM999999990.###')) || ' ' || v_item.unit || ' pack' END),
        public.rnr_fmt_qty(v_need.need, v_item.sell_type, v_item.unit),
        public.rnr_fmt_qty(v_item.stock_qty, v_item.sell_type, v_item.unit));
    END IF;
  END LOOP;
  IF array_length(v_errors, 1) > 0 THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK: %', array_to_string(v_errors, '; ');
  END IF;

  -- Everything checked: now take the invoice number (inside this transaction).
  v_invoice := CASE WHEN v_auto THEN public.rnr_next_invoice_no() ELSE v_given_inv END;
  v_ord := v_ord || jsonb_build_object('invoice_no', v_invoice, 'client_ref', v_client);

  -- Each line keeps its GST (worked out above) in the bill's item list too.
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_idx := v_idx + 1;
    IF v_v2 THEN
      v_cline := v_calc->'lines'->(v_idx - 1);
      v_line := v_line || jsonb_build_object(
        'gst_rate', (v_cline->>'rate')::NUMERIC, 'tax_mode', v_cline->>'mode',
        'taxable_amount', (v_cline->>'taxable')::NUMERIC, 'gst_amount', (v_cline->>'gst')::NUMERIC,
        'price_type', upper(COALESCE(NULLIF(v_line->>'price_type', ''), v_sale_type)));
    END IF;
    v_items_out := v_items_out || v_line;
  END LOOP;
  IF v_ord ? 'items' THEN
    v_ord := v_ord || jsonb_build_object('items', v_items_out);
  END IF;
  v_idx := 0;

  -- Save the bill (only the columns this database has).
  SELECT string_agg(quote_ident(c.column_name), ', ')
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'orders'
    AND v_ord ? c.column_name
    AND c.is_generated = 'NEVER';
  EXECUTE format(
    'INSERT INTO public.orders (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.orders, $1) RETURNING *',
    v_cols
  ) INTO v_order USING v_ord;

  -- Bill lines (+ loose tracking rows).
  FOR v_line IN SELECT * FROM jsonb_array_elements(v_items_out) LOOP
    v_idx := v_idx + 1;
    v_qty := (v_line->>'quantity')::NUMERIC;
    v_total := COALESCE((v_line->>'line_total')::NUMERIC, round(v_qty * COALESCE((v_line->>'base_price')::NUMERIC, 0), 2));
    v_item := NULL;
    v_tier := NULL;
    IF NULLIF(v_line->>'stock_item_id', '') IS NOT NULL THEN
      SELECT * INTO v_item FROM public.product_stock_items WHERE id = (v_line->>'stock_item_id')::UUID;
      IF v_item.sell_type = 'LOOSE' AND NULLIF(v_line->>'price_tier_id', '') IS NOT NULL THEN
        SELECT * INTO v_tier FROM public.product_price_tiers WHERE id = (v_line->>'price_tier_id')::UUID;
      END IF;
    END IF;

    INSERT INTO public.order_items (
      order_id, product_id, product_name, name, quantity, unit, base_price, line_total,
      snapshot_name, snapshot_price, stock_item_id, sell_type, price_tier_id, tier_qty_base,
      gst_rate, tax_mode, hsn_code, price_type, taxable_amount, gst_amount
    ) VALUES (
      v_order.id,
      NULLIF(v_line->>'product_id', ''),
      v_line->>'name',
      v_line->>'name',
      v_qty,
      COALESCE(NULLIF(v_line->>'unit', ''), 'piece'),
      COALESCE((v_line->>'base_price')::NUMERIC, 0),
      v_total,
      v_line->>'name',
      COALESCE((v_line->>'base_price')::NUMERIC, 0),
      NULLIF(v_line->>'stock_item_id', '')::UUID,
      NULLIF(v_line->>'sell_type', ''),
      v_tier.id,
      v_tier.qty_base,
      NULLIF(v_line->>'gst_rate', '')::NUMERIC,
      NULLIF(v_line->>'tax_mode', ''),
      NULLIF(left(trim(COALESCE(v_line->>'hsn_code', '')), 8), ''),
      NULLIF(upper(COALESCE(v_line->>'price_type', '')), ''),
      NULLIF(v_line->>'taxable_amount', '')::NUMERIC,
      NULLIF(v_line->>'gst_amount', '')::NUMERIC
    ) RETURNING id INTO v_oi;

    IF v_item.id IS NOT NULL AND v_item.sell_type = 'LOOSE' THEN
      v_base := CASE WHEN v_tier.id IS NOT NULL THEN round(v_qty * v_tier.qty_base, 3)
                     ELSE round(v_qty * public.rnr_unit_factor(v_line->>'unit'), 3) END;
      v_cost := round(v_base / public.rnr_unit_factor(v_item.unit) * v_item.cost_price, 2);
      UPDATE rnr_sale_left SET left_qty = left_qty - v_base WHERE stock_item_id = v_item.id
        RETURNING left_qty INTO v_left;
      SELECT name INTO v_pname FROM public.products WHERE id = v_item.product_id;
      INSERT INTO public.loose_sale_tracking (
        kind, order_id, order_item_id, invoice_no, product_id, stock_item_id, product_name, unit,
        qty_base, pricing_mode, price_tier_id, tier_qty_base, units_sold, unit_price,
        revenue, cost_per_unit, cost_amount, gross_profit, stock_after, actor, idempotency_key
      ) VALUES (
        'SALE', v_order.id, v_oi, v_invoice, v_item.product_id, v_item.id, v_pname, v_item.unit,
        v_base, CASE WHEN v_tier.id IS NOT NULL THEN 'FIXED' ELSE 'PER_UNIT' END, v_tier.id, v_tier.qty_base,
        v_qty, COALESCE((v_line->>'base_price')::NUMERIC, 0),
        v_total, v_item.cost_price, v_cost, round(v_total - v_cost, 2), v_left,
        NULLIF(trim(COALESCE(p_actor, '')), ''),
        'LST:' || v_invoice || ':' || v_idx::TEXT
      );
    END IF;
  END LOOP;

  -- Take the stock off and log it (rows are already locked).
  FOR v_need IN SELECT n.stock_item_id, n.need FROM rnr_sale_need n ORDER BY n.stock_item_id LOOP
    SELECT * INTO v_item FROM public.product_stock_items WHERE id = v_need.stock_item_id;
    v_after := v_item.stock_qty - v_need.need;
    UPDATE public.product_stock_items SET stock_qty = v_after WHERE id = v_item.id;
    PERFORM public.rnr_log_movement(v_item, 'SALE', v_item.stock_qty, v_after, v_invoice, NULL, p_actor,
      'SALE:' || v_invoice || ':' || v_item.id::TEXT);
  END LOOP;

  RETURN jsonb_build_object('order', to_jsonb(v_order), 'duplicate', false);
END;
$$;

-- ----------------------------------------------------------------------------
-- P9. Save selling options: retail AND wholesale prices
--   Each option may send wholesale_price (packs / per-kg loose) and, for fixed loose prices,
--   wholesale_tiers: [{ qty_base, price, image_url? }] next to price_tiers (retail).
--   An app that does not send them leaves the saved wholesale prices as they are.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_save_stock_items(
  p_product_id UUID,
  p_items      JSONB,
  p_actor      TEXT DEFAULT NULL
)
RETURNS SETOF public.product_stock_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_el      JSONB;
  v_tier    JSONB;
  v_item    public.product_stock_items;
  v_keep    UUID[] := ARRAY[]::UUID[];
  v_qtys    NUMERIC[];
  v_wqtys   NUMERIC[];
  v_type    TEXT;
  v_unit    TEXT;
  v_mode    TEXT;
  v_open    NUMERIC;
  v_size    NUMERIC;
  v_tq      NUMERIC;
  v_tp      NUMERIC;
  v_wp      NUMERIC;
  v_id      UUID;
BEGIN
  PERFORM 1 FROM public.products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % not found', p_product_id;
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'INVALID_OPTIONS: Add the loose stock or at least one package size.';
  END IF;

  -- Options removed in the form: switch off first (history stays). Refuse while they still hold stock.
  SELECT COALESCE(array_agg(NULLIF(e->>'id', '')::UUID) FILTER (WHERE NULLIF(e->>'id', '') IS NOT NULL), ARRAY[]::UUID[])
    INTO v_keep
  FROM jsonb_array_elements(p_items) e;
  FOR v_item IN
    SELECT * FROM public.product_stock_items
    WHERE product_id = p_product_id AND is_active AND NOT (id = ANY (v_keep))
    FOR UPDATE
  LOOP
    IF v_item.stock_qty > 0 THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: "%" still has stock. Use Adjust Stock to bring it to 0 before removing it.',
        COALESCE(v_item.label, CASE WHEN v_item.sell_type = 'LOOSE' THEN 'Loose' ELSE trim(to_char(v_item.pack_size, 'FM999999990.###')) || ' ' || v_item.unit || ' pack' END);
    END IF;
    UPDATE public.product_stock_items SET is_active = false, barcode = NULL WHERE id = v_item.id;
  END LOOP;

  FOR v_el IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_type := upper(COALESCE(v_el->>'sell_type', ''));
    v_unit := lower(COALESCE(v_el->>'unit', ''));
    v_size := NULLIF(v_el->>'pack_size', '')::NUMERIC;
    v_open := COALESCE(NULLIF(v_el->>'opening_qty', '')::NUMERIC, 0);
    v_mode := upper(COALESCE(NULLIF(v_el->>'pricing_mode', ''), 'PER_UNIT'));
    v_wp   := round(NULLIF(v_el->>'wholesale_price', '')::NUMERIC, 2);
    IF v_type NOT IN ('LOOSE', 'PACKAGED') THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: Selling type must be Loose or Packaged.';
    END IF;
    IF v_mode NOT IN ('PER_UNIT', 'FIXED') OR (v_mode = 'FIXED' AND v_type <> 'LOOSE') THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: Fixed prices are only for loose stock.';
    END IF;
    IF public.rnr_unit_factor(v_unit) IS NULL THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: Unknown unit "%".', v_unit;
    END IF;
    IF v_open < 0 OR COALESCE((v_el->>'selling_price')::NUMERIC, 0) < 0 OR COALESCE((v_el->>'cost_price')::NUMERIC, 0) < 0
       OR COALESCE((v_el->>'low_stock_qty')::NUMERIC, 0) < 0 OR COALESCE(v_wp, 1) <= 0 THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: Quantities and prices cannot be negative (a wholesale price must be above 0 or left empty).';
    END IF;

    -- Fixed prices (retail, then wholesale): check them all before saving anything.
    v_qtys := ARRAY[]::NUMERIC[];
    v_wqtys := ARRAY[]::NUMERIC[];
    IF v_mode = 'FIXED' THEN
      IF jsonb_typeof(v_el->'price_tiers') IS DISTINCT FROM 'array' OR jsonb_array_length(v_el->'price_tiers') = 0 THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: Enter a retail price for at least one fixed quantity.';
      END IF;
      FOR v_tier IN SELECT * FROM jsonb_array_elements(v_el->'price_tiers') LOOP
        v_tq := round(NULLIF(v_tier->>'qty_base', '')::NUMERIC, 3);
        v_tp := round(NULLIF(v_tier->>'price', '')::NUMERIC, 2);
        IF v_tq IS NULL OR v_tq <= 0 THEN
          RAISE EXCEPTION 'INVALID_OPTIONS: Every fixed quantity must be greater than 0.';
        END IF;
        IF v_tp IS NULL OR v_tp <= 0 THEN
          RAISE EXCEPTION 'INVALID_OPTIONS: Every fixed price must be greater than 0.';
        END IF;
        IF v_tq = ANY (v_qtys) THEN
          RAISE EXCEPTION 'INVALID_OPTIONS: The same retail quantity is listed twice.';
        END IF;
        v_qtys := v_qtys || v_tq;
      END LOOP;
      IF jsonb_typeof(v_el->'wholesale_tiers') = 'array' THEN
        FOR v_tier IN SELECT * FROM jsonb_array_elements(v_el->'wholesale_tiers') LOOP
          v_tq := round(NULLIF(v_tier->>'qty_base', '')::NUMERIC, 3);
          v_tp := round(NULLIF(v_tier->>'price', '')::NUMERIC, 2);
          IF v_tq IS NULL OR v_tq <= 0 OR v_tp IS NULL OR v_tp <= 0 THEN
            RAISE EXCEPTION 'INVALID_OPTIONS: Every wholesale quantity and price must be greater than 0.';
          END IF;
          IF v_tq = ANY (v_wqtys) THEN
            RAISE EXCEPTION 'INVALID_OPTIONS: The same wholesale quantity is listed twice.';
          END IF;
          v_wqtys := v_wqtys || v_tq;
        END LOOP;
      END IF;
    END IF;

    v_id := NULLIF(v_el->>'id', '')::UUID;
    IF v_id IS NOT NULL THEN
      SELECT * INTO v_item FROM public.product_stock_items WHERE id = v_id AND product_id = p_product_id FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: A selling option no longer exists; refresh and try again.';
      END IF;
      IF v_item.sell_type <> v_type THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: A saved option cannot change between Loose and Packaged; add a new one instead.';
      END IF;
      IF v_item.stock_qty > 0 AND public.rnr_unit_measure(v_item.unit) <> public.rnr_unit_measure(v_unit) THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: % has stock, so its unit cannot change between weight, volume and count.', COALESCE(v_item.label, v_type);
      END IF;
      IF v_type = 'PACKAGED' AND v_item.stock_qty > 0
         AND (v_item.pack_size IS DISTINCT FROM v_size OR v_item.unit IS DISTINCT FROM v_unit) THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: A pack size with stock cannot be resized; add a new package size instead.';
      END IF;
      UPDATE public.product_stock_items SET
        unit            = v_unit,
        pack_size       = CASE WHEN v_type = 'PACKAGED' THEN v_size END,
        pack_type       = CASE WHEN v_type = 'PACKAGED' THEN NULLIF(v_el->>'pack_type', '') END,
        label           = NULLIF(trim(COALESCE(v_el->>'label', '')), ''),
        cost_price      = COALESCE((v_el->>'cost_price')::NUMERIC, 0),
        selling_price   = COALESCE((v_el->>'selling_price')::NUMERIC, 0),
        wholesale_price = CASE WHEN v_el ? 'wholesale_price' THEN v_wp ELSE wholesale_price END,
        low_stock_qty   = COALESCE((v_el->>'low_stock_qty')::NUMERIC, 0),
        show_in_billing = COALESCE((v_el->>'show_in_billing')::BOOLEAN, true),
        sort_order      = COALESCE((v_el->>'sort_order')::INTEGER, sort_order),
        pricing_mode    = v_mode,
        image_url       = CASE WHEN v_el ? 'image_url' THEN NULLIF(trim(COALESCE(v_el->>'image_url', '')), '') ELSE image_url END,
        is_active       = true
      WHERE id = v_id
      RETURNING * INTO v_item;
    ELSE
      IF v_type = 'PACKAGED' AND v_open <> trunc(v_open) THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: Opening packs must be a whole number.';
      END IF;
      INSERT INTO public.product_stock_items (
        product_id, sell_type, unit, pack_size, pack_type, label, stock_qty, low_stock_qty,
        cost_price, selling_price, wholesale_price, show_in_billing, sort_order, pricing_mode, image_url
      ) VALUES (
        p_product_id, v_type, v_unit,
        CASE WHEN v_type = 'PACKAGED' THEN v_size END,
        CASE WHEN v_type = 'PACKAGED' THEN NULLIF(v_el->>'pack_type', '') END,
        NULLIF(trim(COALESCE(v_el->>'label', '')), ''),
        v_open,
        COALESCE((v_el->>'low_stock_qty')::NUMERIC, 0),
        COALESCE((v_el->>'cost_price')::NUMERIC, 0),
        COALESCE((v_el->>'selling_price')::NUMERIC, 0),
        v_wp,
        COALESCE((v_el->>'show_in_billing')::BOOLEAN, true),
        COALESCE((v_el->>'sort_order')::INTEGER, 0),
        v_mode,
        NULLIF(trim(COALESCE(v_el->>'image_url', '')), '')
      ) RETURNING * INTO v_item;
      IF v_open > 0 THEN
        PERFORM public.rnr_log_movement(v_item, 'OPENING', 0, v_open, NULL, 'Opening stock', p_actor, NULL);
      END IF;
    END IF;

    -- Fixed price lists: upsert the given quantities, switch the rest off (old bills keep their link).
    IF v_type = 'LOOSE' THEN
      IF v_mode = 'FIXED' THEN
        FOR v_tier IN SELECT * FROM jsonb_array_elements(v_el->'price_tiers') LOOP
          INSERT INTO public.product_price_tiers (stock_item_id, price_type, qty_base, price, is_active, image_url)
          VALUES (v_item.id, 'RETAIL', round((v_tier->>'qty_base')::NUMERIC, 3), round((v_tier->>'price')::NUMERIC, 2), true,
                  NULLIF(trim(COALESCE(v_tier->>'image_url', '')), ''))
          ON CONFLICT (stock_item_id, price_type, qty_base)
          DO UPDATE SET price = EXCLUDED.price, is_active = true, updated_at = NOW(),
            image_url = CASE WHEN v_tier ? 'image_url' THEN EXCLUDED.image_url ELSE public.product_price_tiers.image_url END;
        END LOOP;
        IF jsonb_typeof(v_el->'wholesale_tiers') = 'array' THEN
          FOR v_tier IN SELECT * FROM jsonb_array_elements(v_el->'wholesale_tiers') LOOP
            INSERT INTO public.product_price_tiers (stock_item_id, price_type, qty_base, price, is_active, image_url)
            VALUES (v_item.id, 'WHOLESALE', round((v_tier->>'qty_base')::NUMERIC, 3), round((v_tier->>'price')::NUMERIC, 2), true,
                    NULLIF(trim(COALESCE(v_tier->>'image_url', '')), ''))
            ON CONFLICT (stock_item_id, price_type, qty_base)
            DO UPDATE SET price = EXCLUDED.price, is_active = true, updated_at = NOW(),
              image_url = CASE WHEN v_tier ? 'image_url' THEN EXCLUDED.image_url ELSE public.product_price_tiers.image_url END;
          END LOOP;
        END IF;
      END IF;
      UPDATE public.product_price_tiers SET is_active = false, updated_at = NOW()
      WHERE stock_item_id = v_item.id AND is_active AND price_type = 'RETAIL' AND NOT (qty_base = ANY (v_qtys));
      -- Wholesale rows change only when the caller sent the wholesale list (or the item is no longer fixed-price).
      IF v_mode <> 'FIXED' OR jsonb_typeof(v_el->'wholesale_tiers') = 'array' THEN
        UPDATE public.product_price_tiers SET is_active = false, updated_at = NOW()
        WHERE stock_item_id = v_item.id AND is_active AND price_type = 'WHOLESALE' AND NOT (qty_base = ANY (v_wqtys));
      END IF;
    END IF;
  END LOOP;

  RETURN QUERY SELECT * FROM public.product_stock_items WHERE product_id = p_product_id AND is_active ORDER BY sort_order, created_at;
END;
$$;

-- ----------------------------------------------------------------------------
-- P10. Quotations: item GST, delivery charges, Retail / Wholesale (never touches stock or invoices)
--   p_quotation: { id?, customer_name, phone, address?, customer_gstin?, quotation_date, valid_until,
--                  sale_type, delivery_charge, discount_type, discount_value, coupon_code?, notes? }
--   p_items    : [{ product_id?, stock_item_id?, price_tier_id?, sell_type?, name, description?,
--                   quantity, unit?, rate, image_url?, gst_rate, tax_mode, hsn_code?, price_type? }]
--   Lines without gst_rate (older app) are saved with the old whole-quotation GST settings.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_save_quotation(
  p_quotation JSONB,
  p_items JSONB,
  p_actor TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id        UUID := NULLIF(p_quotation->>'id', '')::UUID;
  v_q         public.quotations;
  v_line      JSONB;
  v_lines     JSONB := '[]'::jsonb;
  v_idx       INTEGER := 0;
  v_qty       NUMERIC;
  v_rate      NUMERIC;
  v_grate     NUMERIC;
  v_gmode     TEXT;
  v_name      TEXT;
  v_phone     TEXT := regexp_replace(COALESCE(p_quotation->>'phone', ''), '\D', '', 'g');
  v_gstin     TEXT := NULLIF(upper(regexp_replace(COALESCE(p_quotation->>'customer_gstin', ''), '\s', '', 'g')), '');
  v_date      DATE;
  v_valid     DATE;
  v_old_gst   BOOLEAN := COALESCE((p_quotation->>'is_gst')::BOOLEAN, false);
  v_old_rate  NUMERIC := COALESCE(NULLIF(p_quotation->>'gst_percentage', '')::NUMERIC, 0);
  v_old_mode  TEXT := lower(COALESCE(NULLIF(p_quotation->>'tax_mode', ''), 'exclusive'));
  v_sale_type TEXT := upper(COALESCE(NULLIF(p_quotation->>'sale_type', ''), 'RETAIL'));
  v_delivery  NUMERIC := round(COALESCE(NULLIF(p_quotation->>'delivery_charge', '')::NUMERIC, 0), 2);
  v_dtype     TEXT := upper(COALESCE(NULLIF(p_quotation->>'discount_type', ''), 'FIXED'));
  v_dvalue    NUMERIC := COALESCE(NULLIF(p_quotation->>'discount_value', '')::NUMERIC, 0);
  v_sub       NUMERIC := 0;
  v_disc      NUMERIC := 0;
  v_calc      JSONB;
  v_cline     JSONB;
  v_rates     NUMERIC[];
  v_modes     TEXT[];
  v_item      public.product_stock_items;
  v_tier      public.product_price_tiers;
  v_img       TEXT;
  v_ccode     TEXT := NULLIF(upper(trim(COALESCE(p_quotation->>'coupon_code', ''))), '');
  v_coupon    public.coupons;
  v_cpct      NUMERIC := 0;
  v_cdisc     NUMERIC := 0;
  v_old_code  TEXT;
  v_old_pct   NUMERIC;
  v_problem   TEXT;
BEGIN
  -- Header checks
  BEGIN
    v_date  := COALESCE(NULLIF(p_quotation->>'quotation_date', '')::DATE, CURRENT_DATE);
    v_valid := COALESCE(NULLIF(p_quotation->>'valid_until', '')::DATE, v_date + 30);
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The quotation date or valid-until date is not a real date.';
  END;
  IF v_valid < v_date THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: Valid Until cannot be before the quotation date.';
  END IF;
  IF v_date > CURRENT_DATE + 1 OR v_date < CURRENT_DATE - 3650 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The quotation date must be today or a past date.';
  END IF;
  IF v_valid > v_date + 366 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: Valid Until can be at most one year after the quotation date.';
  END IF;
  IF length(v_phone) NOT IN (0, 10) THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The mobile number must have 10 digits (or be left empty).';
  END IF;
  IF length(COALESCE(p_quotation->>'customer_name', '')) > 120 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The customer name is too long.';
  END IF;
  IF v_gstin IS NOT NULL AND v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The GSTIN "%" is not a valid 15-character GSTIN.', v_gstin;
  END IF;
  IF v_sale_type NOT IN ('RETAIL', 'WHOLESALE') THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: Selling type must be Retail or Wholesale.';
  END IF;
  IF v_delivery < 0 OR v_delivery > 99999999.99 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: Delivery charges must be ₹0 or more.';
  END IF;
  IF v_old_mode NOT IN ('exclusive', 'inclusive') THEN
    v_old_mode := 'exclusive';
  END IF;
  IF NOT v_old_gst THEN v_old_rate := 0; END IF;
  IF v_dtype NOT IN ('FIXED', 'PERCENT') OR v_dvalue < 0 OR (v_dtype = 'PERCENT' AND v_dvalue > 100) THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The discount is not valid.';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: Add at least one item to the quotation.';
  END IF;
  IF jsonb_array_length(p_items) > 500 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: A quotation can have at most 500 lines.';
  END IF;

  -- Line checks + subtotal; each line gets its GST (its own, or the old whole-quotation setting).
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_name := trim(COALESCE(v_line->>'name', ''));
    BEGIN
      v_qty   := COALESCE(NULLIF(v_line->>'quantity', '')::NUMERIC, 0);
      v_rate  := COALESCE(NULLIF(v_line->>'rate', '')::NUMERIC, -1);
      v_grate := COALESCE(NULLIF(v_line->>'gst_rate', '')::NUMERIC, v_old_rate);
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" has a quantity, rate or GST that is not a number.', COALESCE(NULLIF(v_name, ''), 'An item');
    END;
    v_gmode := lower(COALESCE(NULLIF(v_line->>'tax_mode', ''), v_old_mode));
    IF v_name = '' THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: Every line needs an item name.';
    END IF;
    IF v_qty <= 0 OR v_qty > 1000000 THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" needs a quantity greater than 0.', v_name;
    END IF;
    IF v_rate < 0 OR v_rate > 99999999.99 THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" needs a rate of 0 or more.', v_name;
    END IF;
    IF v_grate < 0 OR v_grate > 100 THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" needs a GST rate between 0 and 100%%.', v_name;
    END IF;
    IF v_gmode NOT IN ('inclusive', 'exclusive') THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" must be GST Inclusive or Exclusive.', v_name;
    END IF;
    IF COALESCE(upper(NULLIF(v_line->>'price_type', '')), v_sale_type) NOT IN ('RETAIL', 'WHOLESALE') THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" has an unknown price type.', v_name;
    END IF;
    IF (NULLIF(v_line->>'price_tier_id', '') IS NOT NULL OR upper(COALESCE(v_line->>'sell_type', '')) = 'PACKAGED')
       AND v_qty <> trunc(v_qty) THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" is sold in whole units; use a whole number.', v_name;
    END IF;
    v_sub := v_sub + v_qty * v_rate;
    v_lines := v_lines || (v_line || jsonb_build_object('gst_rate', round(v_grate, 2), 'tax_mode', v_gmode,
      'price_type', COALESCE(upper(NULLIF(v_line->>'price_type', '')), v_sale_type)));
  END LOOP;
  v_sub := round(v_sub, 2);
  IF v_sub > 99999999.99 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The quotation total is too large.';
  END IF;

  -- Discount (before GST)
  v_disc := CASE WHEN v_dtype = 'PERCENT' THEN round(v_sub * v_dvalue / 100, 2) ELSE round(v_dvalue, 2) END;
  v_disc := LEAST(v_sub, GREATEST(0, v_disc));

  -- Coupon (optional): checked against the coupon's own rules, never counted as used here.
  IF v_ccode IS NOT NULL THEN
    IF v_id IS NOT NULL THEN
      SELECT upper(coupon_code), coupon_percentage INTO v_old_code, v_old_pct FROM public.quotations WHERE id = v_id;
    END IF;
    SELECT * INTO v_coupon FROM public.coupons WHERE upper(code) = v_ccode;
    IF v_old_code IS NOT DISTINCT FROM v_ccode AND v_old_pct > 0 THEN
      v_cpct := v_old_pct;
      IF v_coupon.id IS NOT NULL AND COALESCE(v_coupon.min_order_value, 0) > 0 AND v_sub < v_coupon.min_order_value THEN
        RAISE EXCEPTION 'COUPON_INVALID: % needs a minimum order of ₹%. Remove the coupon or add items.', v_ccode, to_char(v_coupon.min_order_value, 'FM999999990.00');
      END IF;
    ELSE
      v_problem := public.rnr_coupon_problem(v_coupon, v_sub, v_phone);
      IF v_problem IS NOT NULL THEN
        RAISE EXCEPTION 'COUPON_INVALID: %: %', v_ccode, v_problem;
      END IF;
      v_cpct := v_coupon.percentage;
    END IF;
    v_cdisc := round(v_sub * v_cpct / 100, 2);
  END IF;

  -- Item GST totals (same rules as a bill).
  v_calc := public.rnr_bill_calc(v_lines, v_disc + v_cdisc, v_delivery);
  SELECT array_agg(DISTINCT (l->>'gst_rate')::NUMERIC) FILTER (WHERE (l->>'gst_rate')::NUMERIC > 0),
         array_agg(DISTINCT l->>'tax_mode') FILTER (WHERE (l->>'gst_rate')::NUMERIC > 0)
    INTO v_rates, v_modes
  FROM jsonb_array_elements(v_lines) l;

  IF v_id IS NULL THEN
    INSERT INTO public.quotations (
      customer_name, phone, address, customer_gstin, quotation_date, valid_until, status,
      is_gst, gst_percentage, tax_mode, discount_type, discount_value,
      subtotal, discount_amount, taxable_amount, gst_amount, grand_total, notes, created_by, updated_by,
      coupon_code, coupon_percentage, coupon_discount, sale_type, delivery_charge
    ) VALUES (
      trim(COALESCE(p_quotation->>'customer_name', '')), v_phone,
      NULLIF(trim(COALESCE(p_quotation->>'address', '')), ''),
      v_gstin,
      v_date, v_valid, 'OPEN',
      (v_calc->>'gst')::NUMERIC > 0,
      CASE WHEN COALESCE(array_length(v_rates, 1), 0) = 1 THEN v_rates[1] ELSE 0 END,
      CASE WHEN COALESCE(array_length(v_modes, 1), 0) = 1 THEN v_modes[1] ELSE 'exclusive' END,
      v_dtype, v_dvalue,
      (v_calc->>'subtotal')::NUMERIC, (v_calc->>'discount')::NUMERIC, (v_calc->>'taxable')::NUMERIC,
      (v_calc->>'gst')::NUMERIC, (v_calc->>'grand_total')::NUMERIC,
      NULLIF(left(trim(COALESCE(p_quotation->>'notes', '')), 2000), ''),
      NULLIF(trim(COALESCE(p_actor, '')), ''), NULLIF(trim(COALESCE(p_actor, '')), ''),
      v_ccode, v_cpct, v_cdisc, v_sale_type, v_delivery
    ) RETURNING * INTO v_q;
  ELSE
    -- Edit in place: the number stays; a converted or cancelled quotation is locked.
    SELECT * INTO v_q FROM public.quotations WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: This quotation no longer exists.';
    END IF;
    IF v_q.status <> 'OPEN' THEN
      RAISE EXCEPTION 'QUOTATION_LOCKED: % is % and can no longer be edited.', v_q.quotation_no, lower(v_q.status);
    END IF;
    UPDATE public.quotations SET
      customer_name = trim(COALESCE(p_quotation->>'customer_name', '')),
      phone = v_phone,
      address = NULLIF(trim(COALESCE(p_quotation->>'address', '')), ''),
      customer_gstin = v_gstin,
      quotation_date = v_date,
      valid_until = v_valid,
      is_gst = (v_calc->>'gst')::NUMERIC > 0,
      gst_percentage = CASE WHEN COALESCE(array_length(v_rates, 1), 0) = 1 THEN v_rates[1] ELSE 0 END,
      tax_mode = CASE WHEN COALESCE(array_length(v_modes, 1), 0) = 1 THEN v_modes[1] ELSE 'exclusive' END,
      discount_type = v_dtype, discount_value = v_dvalue,
      subtotal = (v_calc->>'subtotal')::NUMERIC, discount_amount = (v_calc->>'discount')::NUMERIC,
      taxable_amount = (v_calc->>'taxable')::NUMERIC, gst_amount = (v_calc->>'gst')::NUMERIC,
      grand_total = (v_calc->>'grand_total')::NUMERIC,
      notes = NULLIF(left(trim(COALESCE(p_quotation->>'notes', '')), 2000), ''),
      updated_by = NULLIF(trim(COALESCE(p_actor, '')), ''),
      coupon_code = v_ccode, coupon_percentage = v_cpct, coupon_discount = v_cdisc,
      sale_type = v_sale_type, delivery_charge = v_delivery
    WHERE id = v_id
    RETURNING * INTO v_q;
    DELETE FROM public.quotation_items WHERE quotation_id = v_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
    v_idx := v_idx + 1;
    v_cline := v_calc->'lines'->(v_idx - 1);
    v_qty := (v_line->>'quantity')::NUMERIC;
    v_rate := round((v_line->>'rate')::NUMERIC, 2);
    v_item := NULL;
    v_tier := NULL;
    IF NULLIF(v_line->>'stock_item_id', '') IS NOT NULL THEN
      SELECT * INTO v_item FROM public.product_stock_items WHERE id = (v_line->>'stock_item_id')::UUID;
    END IF;
    IF v_item.id IS NOT NULL AND NULLIF(v_line->>'price_tier_id', '') IS NOT NULL THEN
      SELECT * INTO v_tier FROM public.product_price_tiers
      WHERE id = (v_line->>'price_tier_id')::UUID AND stock_item_id = v_item.id;
    END IF;
    v_img := NULLIF(trim(COALESCE(v_line->>'image_url', '')), '');
    IF v_img IS NOT NULL AND (length(v_img) > 2048 OR v_img !~* '^https?://') THEN v_img := NULL; END IF;
    INSERT INTO public.quotation_items (
      quotation_id, line_no, product_id, stock_item_id, price_tier_id, tier_qty_base, sell_type,
      name, description, quantity, unit, rate, line_total, image_url,
      gst_rate, tax_mode, hsn_code, price_type, taxable_amount, gst_amount
    ) VALUES (
      v_q.id, v_idx,
      COALESCE(v_item.product_id::TEXT, NULLIF(v_line->>'product_id', '')),
      v_item.id, v_tier.id, v_tier.qty_base,
      CASE WHEN v_item.id IS NOT NULL THEN v_item.sell_type ELSE NULL END,
      left(trim(v_line->>'name'), 200),
      NULLIF(left(trim(COALESCE(v_line->>'description', '')), 500), ''),
      v_qty,
      NULLIF(left(trim(COALESCE(v_line->>'unit', '')), 20), ''),
      v_rate, round(v_qty * v_rate, 2), v_img,
      (v_line->>'gst_rate')::NUMERIC, v_line->>'tax_mode',
      NULLIF(left(trim(COALESCE(v_line->>'hsn_code', '')), 8), ''),
      v_line->>'price_type',
      (v_cline->>'taxable')::NUMERIC, (v_cline->>'gst')::NUMERIC
    );
  END LOOP;

  RETURN jsonb_build_object(
    'quotation', to_jsonb(v_q),
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.line_no) FROM public.quotation_items i WHERE i.quotation_id = v_q.id), '[]'::jsonb)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- P11. Sales login passcode (hashed by the app; empty = the server default applies)
-- ----------------------------------------------------------------------------
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS sales_passcode_hash TEXT;

-- ----------------------------------------------------------------------------
-- Permissions
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.rnr_next_invoice_no() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_peek_invoice_no() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_bill_calc(JSONB, NUMERIC, NUMERIC) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_record_sale(JSONB, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_save_stock_items(UUID, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_save_quotation(JSONB, JSONB, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Quick check after running:
--   SELECT public.rnr_peek_invoice_no();                       -- INV-2026-000001 on a fresh counter
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'products' AND column_name IN ('hsn_code', 'gst_rate', 'gst_mode');
--   SELECT price_type, count(*) FROM product_price_tiers GROUP BY 1;   -- old rows are RETAIL
