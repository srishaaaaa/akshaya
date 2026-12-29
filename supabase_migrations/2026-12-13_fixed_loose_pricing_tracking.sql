-- ============================================================================
-- AKSHAYA PRODUCTS - FIXED LOOSE PRICES + LOOSE PRODUCT TRACKING
-- 2026-12-13   (run AFTER 2026-12-11_loose_packaged_inventory.sql)
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again. ADDITIVE ONLY: nothing is dropped or deleted, no
-- product, bill, stock or log row is changed except through the functions
-- below when the app calls them.
--
-- BEFORE RUNNING ON A DATABASE WITH REAL DATA: take a backup first.
--
-- What it adds
--   L1. product_stock_items.pricing_mode   PER_UNIT (₹ per kg / L, any weight)
--                                          or FIXED (a price for each set quantity)
--   L2. product_price_tiers                the FIXED quantity -> price list of a loose item
--   L3. order_items.price_tier_id / tier_qty_base   which fixed quantity a bill line sold
--   L4. loose_sale_tracking                one row per loose bill line (and per
--                                          return), with the cost, revenue and profit
--                                          worked out at the time of the sale
--   L5. Functions (replaced / new; same names and arguments as before):
--         rnr_save_stock_items   + pricing mode and fixed prices
--         rnr_record_sale        + fixed-price lines and loose tracking rows
--         rnr_adjust_stock       + a tracking row for loose customer returns
--         rnr_void_sale  (new)   cancelling / deleting a bill puts its stock back once
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- L1. Pricing mode on a selling option
-- ----------------------------------------------------------------------------
ALTER TABLE public.product_stock_items ADD COLUMN IF NOT EXISTS pricing_mode TEXT NOT NULL DEFAULT 'PER_UNIT';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'psi_pricing_mode_valid') THEN
    ALTER TABLE public.product_stock_items
      ADD CONSTRAINT psi_pricing_mode_valid CHECK (pricing_mode IN ('PER_UNIT', 'FIXED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'psi_fixed_is_loose') THEN
    ALTER TABLE public.product_stock_items
      ADD CONSTRAINT psi_fixed_is_loose CHECK (pricing_mode = 'PER_UNIT' OR sell_type = 'LOOSE');
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- L2. Fixed prices: one row per quantity (base units: mg / ml) of a loose option
-- Rows are switched off, never deleted, so old bills keep pointing at them.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_price_tiers (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id  UUID NOT NULL REFERENCES public.product_stock_items(id) ON DELETE CASCADE,
  qty_base       NUMERIC(18,3) NOT NULL CHECK (qty_base > 0),
  price          NUMERIC(12,2) NOT NULL CHECK (price > 0),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (stock_item_id, qty_base)
);
CREATE INDEX IF NOT EXISTS idx_price_tiers_item ON public.product_price_tiers (stock_item_id, qty_base);


-- ----------------------------------------------------------------------------
-- L3. Bill lines remember the fixed quantity they sold
-- ----------------------------------------------------------------------------
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS price_tier_id UUID REFERENCES public.product_price_tiers(id) ON DELETE SET NULL;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS tier_qty_base NUMERIC(18,3);


-- ----------------------------------------------------------------------------
-- L4. Loose product tracking. Written only by the sale / return / cancel
-- functions; cost and price are copied at the time, so editing a product
-- later never changes old rows.
--   kind SALE   : qty_base > 0, revenue = line total, cost = qty x cost price
--   kind RETURN : qty_base < 0 (customer return against the invoice)
--   reversed_at : the bill was cancelled / deleted and its stock put back
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.loose_sale_tracking (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kind            TEXT NOT NULL CHECK (kind IN ('SALE', 'RETURN')),
  order_id        UUID,
  order_item_id   UUID,
  invoice_no      TEXT,
  product_id      UUID,
  stock_item_id   UUID REFERENCES public.product_stock_items(id) ON DELETE RESTRICT,
  product_name    TEXT,
  unit            TEXT NOT NULL,          -- the item's unit (kg, g, L, ml): cost price is per this unit
  qty_base        NUMERIC(18,3) NOT NULL, -- mg / ml; negative for returns
  pricing_mode    TEXT,
  price_tier_id   UUID,
  tier_qty_base   NUMERIC(18,3),
  units_sold      NUMERIC(14,3),          -- bill line quantity (count of fixed packs, or weight in `unit`)
  unit_price      NUMERIC(12,2),          -- bill line rate
  revenue         NUMERIC(12,2) NOT NULL DEFAULT 0,
  cost_per_unit   NUMERIC(12,2) NOT NULL DEFAULT 0,
  cost_amount     NUMERIC(12,2) NOT NULL DEFAULT 0,
  gross_profit    NUMERIC(12,2) NOT NULL DEFAULT 0,
  stock_after     NUMERIC(18,3),
  actor           TEXT,
  reversed_at     TIMESTAMPTZ,
  reversed_by     TEXT,
  reverse_reason  TEXT,
  idempotency_key TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_loose_tracking_created ON public.loose_sale_tracking (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_loose_tracking_invoice ON public.loose_sale_tracking (invoice_no);
CREATE INDEX IF NOT EXISTS idx_loose_tracking_item ON public.loose_sale_tracking (stock_item_id, created_at DESC);


-- ----------------------------------------------------------------------------
-- L5a. Add / edit a product's selling options (+ pricing mode and fixed prices).
-- p_items: [{ id?, sell_type, unit, pack_size?, pack_type?, label?, cost_price,
--            selling_price, low_stock_qty (base units), opening_qty (base units, new only),
--            show_in_billing, sort_order,
--            pricing_mode? ('PER_UNIT' | 'FIXED'), price_tiers?: [{ qty_base, price }] }]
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
  v_type    TEXT;
  v_unit    TEXT;
  v_mode    TEXT;
  v_open    NUMERIC;
  v_size    NUMERIC;
  v_tq      NUMERIC;
  v_tp      NUMERIC;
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
       OR COALESCE((v_el->>'low_stock_qty')::NUMERIC, 0) < 0 THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: Quantities and prices cannot be negative.';
    END IF;

    -- Fixed prices: check them all before saving anything.
    v_qtys := ARRAY[]::NUMERIC[];
    IF v_mode = 'FIXED' THEN
      IF jsonb_typeof(v_el->'price_tiers') IS DISTINCT FROM 'array' OR jsonb_array_length(v_el->'price_tiers') = 0 THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: Enter a price for at least one fixed quantity.';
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
          RAISE EXCEPTION 'INVALID_OPTIONS: The same fixed quantity is listed twice.';
        END IF;
        v_qtys := v_qtys || v_tq;
      END LOOP;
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
        low_stock_qty   = COALESCE((v_el->>'low_stock_qty')::NUMERIC, 0),
        show_in_billing = COALESCE((v_el->>'show_in_billing')::BOOLEAN, true),
        sort_order      = COALESCE((v_el->>'sort_order')::INTEGER, sort_order),
        pricing_mode    = v_mode,
        is_active       = true
      WHERE id = v_id
      RETURNING * INTO v_item;
    ELSE
      IF v_type = 'PACKAGED' AND v_open <> trunc(v_open) THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: Opening packs must be a whole number.';
      END IF;
      INSERT INTO public.product_stock_items (
        product_id, sell_type, unit, pack_size, pack_type, label, stock_qty, low_stock_qty,
        cost_price, selling_price, show_in_billing, sort_order, pricing_mode
      ) VALUES (
        p_product_id, v_type, v_unit,
        CASE WHEN v_type = 'PACKAGED' THEN v_size END,
        CASE WHEN v_type = 'PACKAGED' THEN NULLIF(v_el->>'pack_type', '') END,
        NULLIF(trim(COALESCE(v_el->>'label', '')), ''),
        v_open,
        COALESCE((v_el->>'low_stock_qty')::NUMERIC, 0),
        COALESCE((v_el->>'cost_price')::NUMERIC, 0),
        COALESCE((v_el->>'selling_price')::NUMERIC, 0),
        COALESCE((v_el->>'show_in_billing')::BOOLEAN, true),
        COALESCE((v_el->>'sort_order')::INTEGER, 0),
        v_mode
      ) RETURNING * INTO v_item;
      IF v_open > 0 THEN
        PERFORM public.rnr_log_movement(v_item, 'OPENING', 0, v_open, NULL, 'Opening stock', p_actor, NULL);
      END IF;
    END IF;

    -- Fixed price list: upsert the given quantities, switch the rest off (old bills keep their link).
    IF v_type = 'LOOSE' THEN
      IF v_mode = 'FIXED' THEN
        FOR v_tier IN SELECT * FROM jsonb_array_elements(v_el->'price_tiers') LOOP
          INSERT INTO public.product_price_tiers (stock_item_id, qty_base, price, is_active)
          VALUES (v_item.id, round((v_tier->>'qty_base')::NUMERIC, 3), round((v_tier->>'price')::NUMERIC, 2), true)
          ON CONFLICT (stock_item_id, qty_base)
          DO UPDATE SET price = EXCLUDED.price, is_active = true, updated_at = NOW();
        END LOOP;
      END IF;
      UPDATE public.product_price_tiers SET is_active = false, updated_at = NOW()
      WHERE stock_item_id = v_item.id AND is_active AND NOT (qty_base = ANY (v_qtys));
    END IF;
  END LOOP;

  RETURN QUERY SELECT * FROM public.product_stock_items WHERE product_id = p_product_id AND is_active ORDER BY sort_order, created_at;
END;
$$;


-- ----------------------------------------------------------------------------
-- L5b. Save a bill and take its stock off, all-or-nothing.
--   p_items : [{ product_id?, stock_item_id?, sell_type?, name, quantity, unit, base_price,
--                line_total, price_tier_id? }]
--     LOOSE per-unit lines : quantity is in `unit` (0.1 with unit "kg" = 100 g).
--     LOOSE fixed lines    : price_tier_id set, quantity = how many of that fixed quantity.
--     PACKAGED lines       : quantity is a whole number of packs.
-- Every loose line also writes one loose_sale_tracking row (cost copied now).
-- Retry-safe (same invoice_no never saves twice) and concurrency-safe (row locks).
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
  v_invoice  TEXT := NULLIF(trim(COALESCE(p_order->>'invoice_no', '')), '');
  v_existing public.orders;
  v_order    public.orders;
  v_cols     TEXT;
  v_line     JSONB;
  v_item     public.product_stock_items;
  v_tier     public.product_price_tiers;
  v_need     RECORD;
  v_after    NUMERIC;
  v_errors   TEXT[] := ARRAY[]::TEXT[];
  v_pname    TEXT;
  v_qty      NUMERIC;
  v_base     NUMERIC;
  v_total    NUMERIC;
  v_cost     NUMERIC;
  v_left     NUMERIC;
  v_oi       UUID;
  v_idx      INTEGER := 0;
BEGIN
  IF v_invoice IS NULL THEN
    RAISE EXCEPTION 'INVALID_SALE: invoice number is required';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_SALE: items must be a list';
  END IF;

  -- Serialise retries of the same bill.
  PERFORM pg_advisory_xact_lock(hashtext('rnr_sale:' || v_invoice));
  SELECT * INTO v_existing FROM public.orders WHERE invoice_no = v_invoice LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('order', to_jsonb(v_existing), 'duplicate', true);
  END IF;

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

  -- Save the bill (only the columns this database has).
  SELECT string_agg(quote_ident(c.column_name), ', ')
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'orders'
    AND p_order ? c.column_name
    AND c.is_generated = 'NEVER';
  EXECUTE format(
    'INSERT INTO public.orders (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.orders, $1) RETURNING *',
    v_cols
  ) INTO v_order USING p_order;

  -- Bill lines (+ loose tracking rows).
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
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
      snapshot_name, snapshot_price, stock_item_id, sell_type, price_tier_id, tier_qty_base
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
      v_tier.qty_base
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
-- L5c. Stock adjustments (unchanged rules) + a tracking row when loose stock
-- comes back from a customer against an invoice.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_adjust_stock(
  p_item_id   UUID,
  p_type      TEXT,
  p_qty       NUMERIC,
  p_reference TEXT DEFAULT NULL,
  p_notes     TEXT DEFAULT NULL,
  p_actor     TEXT DEFAULT NULL,
  p_key       TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type    TEXT := upper(COALESCE(p_type, ''));
  v_ref     TEXT := NULLIF(trim(COALESCE(p_reference, '')), '');
  v_item    public.product_stock_items;
  v_after   NUMERIC;
  v_log     public.inventory_logs;
  v_sold    NUMERIC;
  v_back    NUMERIC;
  v_order   UUID;
  v_t_qty   NUMERIC;
  v_t_rev   NUMERIC;
  v_t_cost  NUMERIC;
  v_rev     NUMERIC;
  v_cost    NUMERIC;
  v_pname   TEXT;
BEGIN
  IF p_key IS NOT NULL THEN
    SELECT * INTO v_log FROM public.inventory_logs WHERE idempotency_key = p_key;
    IF FOUND THEN
      RETURN jsonb_build_object('movement', to_jsonb(v_log), 'duplicate', true);
    END IF;
  END IF;
  IF v_type NOT IN ('PURCHASE', 'CUSTOMER_RETURN', 'SUPPLIER_RETURN', 'DAMAGE', 'CORRECTION') THEN
    RAISE EXCEPTION 'INVALID_ADJUSTMENT: Unknown adjustment type %', p_type;
  END IF;
  IF p_qty IS NULL OR p_qty < 0 OR (v_type <> 'CORRECTION' AND p_qty = 0) THEN
    RAISE EXCEPTION 'INVALID_ADJUSTMENT: Enter a quantity greater than 0.';
  END IF;

  SELECT * INTO v_item FROM public.product_stock_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_ADJUSTMENT: Selling option not found; refresh and try again.';
  END IF;
  IF v_item.sell_type = 'PACKAGED' AND p_qty <> trunc(p_qty) THEN
    RAISE EXCEPTION 'INVALID_ADJUSTMENT: Packs are counted in whole numbers.';
  END IF;

  IF v_type = 'CUSTOMER_RETURN' AND v_ref IS NOT NULL THEN
    SELECT id INTO v_order FROM public.orders WHERE invoice_no = v_ref LIMIT 1;
    IF v_order IS NOT NULL THEN
      SELECT COALESCE(SUM(CASE WHEN v_item.sell_type = 'LOOSE' AND oi.tier_qty_base IS NOT NULL
                               THEN oi.quantity * oi.tier_qty_base
                               WHEN v_item.sell_type = 'LOOSE'
                               THEN oi.quantity * public.rnr_unit_factor(oi.unit)
                               ELSE oi.quantity END), 0)
        INTO v_sold
      FROM public.order_items oi
      WHERE oi.order_id = v_order AND oi.stock_item_id = v_item.id;
      SELECT COALESCE(SUM(quantity), 0) INTO v_back
      FROM public.inventory_logs
      WHERE stock_item_id = v_item.id AND movement_type = 'CUSTOMER_RETURN' AND reference_id = v_ref;
      IF v_sold = 0 THEN
        RAISE EXCEPTION 'INVALID_ADJUSTMENT: Invoice % did not sell this item.', v_ref;
      END IF;
      IF v_back + p_qty > v_sold THEN
        RAISE EXCEPTION 'INVALID_ADJUSTMENT: Invoice % sold % and % was already returned; this return is too large.',
          v_ref,
          public.rnr_fmt_qty(v_sold, v_item.sell_type, v_item.unit),
          public.rnr_fmt_qty(v_back, v_item.sell_type, v_item.unit);
      END IF;
    END IF;
  END IF;

  v_after := CASE v_type
    WHEN 'PURCHASE'        THEN v_item.stock_qty + p_qty
    WHEN 'CUSTOMER_RETURN' THEN v_item.stock_qty + p_qty
    WHEN 'SUPPLIER_RETURN' THEN v_item.stock_qty - p_qty
    WHEN 'DAMAGE'          THEN v_item.stock_qty - p_qty
    ELSE p_qty
  END;
  IF v_after < 0 THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK: Only % in stock; cannot take off %.',
      public.rnr_fmt_qty(v_item.stock_qty, v_item.sell_type, v_item.unit),
      public.rnr_fmt_qty(p_qty, v_item.sell_type, v_item.unit);
  END IF;
  IF v_after = v_item.stock_qty THEN
    RAISE EXCEPTION 'INVALID_ADJUSTMENT: Nothing to change; the new stock equals the current stock.';
  END IF;

  UPDATE public.product_stock_items SET stock_qty = v_after WHERE id = v_item.id;
  v_log := public.rnr_log_movement(v_item, v_type, v_item.stock_qty, v_after, p_reference, p_notes, p_actor, p_key);

  -- Loose stock returned against a tracked sale: record it at that sale's own price and cost.
  IF v_type = 'CUSTOMER_RETURN' AND v_item.sell_type = 'LOOSE' AND v_order IS NOT NULL THEN
    SELECT SUM(qty_base), SUM(revenue), SUM(cost_amount)
      INTO v_t_qty, v_t_rev, v_t_cost
    FROM public.loose_sale_tracking
    WHERE invoice_no = v_ref AND stock_item_id = v_item.id AND kind = 'SALE' AND reversed_at IS NULL;
    IF COALESCE(v_t_qty, 0) > 0 THEN
      v_rev  := round(v_t_rev  * p_qty / v_t_qty, 2);
      v_cost := round(v_t_cost * p_qty / v_t_qty, 2);
      SELECT name INTO v_pname FROM public.products WHERE id = v_item.product_id;
      INSERT INTO public.loose_sale_tracking (
        kind, order_id, invoice_no, product_id, stock_item_id, product_name, unit, qty_base,
        pricing_mode, unit_price, revenue, cost_per_unit, cost_amount, gross_profit, stock_after,
        actor, idempotency_key
      ) VALUES (
        'RETURN', v_order, v_ref, v_item.product_id, v_item.id, v_pname, v_item.unit, -p_qty,
        v_item.pricing_mode, NULL, -v_rev,
        CASE WHEN v_t_qty > 0 THEN round(v_t_cost / (v_t_qty / public.rnr_unit_factor(v_item.unit)), 2) ELSE 0 END,
        -v_cost, round(-v_rev + v_cost, 2), v_after,
        NULLIF(trim(COALESCE(p_actor, '')), ''),
        'LSTR:' || v_log.id::TEXT
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('movement', to_jsonb(v_log), 'duplicate', false);
END;
$$;


-- ----------------------------------------------------------------------------
-- L5d. Cancel / delete a bill: put back the stock it took (less anything the
-- customer already returned) and mark its loose tracking rows as reversed.
-- Runs once per bill; calling it again changes nothing.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_void_sale(
  p_invoice TEXT,
  p_actor   TEXT DEFAULT NULL,
  p_reason  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice TEXT := NULLIF(trim(COALESCE(p_invoice, '')), '');
  v_order   public.orders;
  v_row     RECORD;
  v_item    public.product_stock_items;
  v_back    NUMERIC;
  v_give    NUMERIC;
  v_after   NUMERIC;
  v_count   INTEGER := 0;
BEGIN
  IF v_invoice IS NULL THEN
    RAISE EXCEPTION 'INVALID_VOID: invoice number is required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('rnr_sale:' || v_invoice));
  SELECT * INTO v_order FROM public.orders WHERE invoice_no = v_invoice LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('restored', 0, 'found', false);
  END IF;

  FOR v_row IN
    SELECT oi.stock_item_id,
           SUM(CASE WHEN psi.sell_type = 'LOOSE' AND oi.tier_qty_base IS NOT NULL THEN oi.quantity * oi.tier_qty_base
                    WHEN psi.sell_type = 'LOOSE' THEN oi.quantity * public.rnr_unit_factor(oi.unit)
                    ELSE oi.quantity END) AS sold
    FROM public.order_items oi
    JOIN public.product_stock_items psi ON psi.id = oi.stock_item_id
    WHERE oi.order_id = v_order.id
    GROUP BY oi.stock_item_id
    ORDER BY oi.stock_item_id
  LOOP
    -- Already put back by an earlier cancel?
    PERFORM 1 FROM public.inventory_logs WHERE idempotency_key = 'VOID:' || v_invoice || ':' || v_row.stock_item_id::TEXT;
    CONTINUE WHEN FOUND;
    -- Only stock that was actually taken by this bill's sale.
    PERFORM 1 FROM public.inventory_logs WHERE idempotency_key = 'SALE:' || v_invoice || ':' || v_row.stock_item_id::TEXT;
    CONTINUE WHEN NOT FOUND;

    SELECT * INTO v_item FROM public.product_stock_items WHERE id = v_row.stock_item_id FOR UPDATE;
    SELECT COALESCE(SUM(quantity), 0) INTO v_back
    FROM public.inventory_logs
    WHERE stock_item_id = v_item.id AND movement_type = 'CUSTOMER_RETURN' AND reference_id = v_invoice;
    v_give := round(GREATEST(v_row.sold - v_back, 0), 3);
    IF v_give <= 0 THEN
      CONTINUE;
    END IF;
    v_after := v_item.stock_qty + v_give;
    UPDATE public.product_stock_items SET stock_qty = v_after WHERE id = v_item.id;
    PERFORM public.rnr_log_movement(v_item, 'VOID', v_item.stock_qty, v_after, v_invoice,
      COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Bill cancelled'), p_actor,
      'VOID:' || v_invoice || ':' || v_item.id::TEXT);
    v_count := v_count + 1;
  END LOOP;

  UPDATE public.loose_sale_tracking
     SET reversed_at = NOW(),
         reversed_by = NULLIF(trim(COALESCE(p_actor, '')), ''),
         reverse_reason = COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Bill cancelled')
   WHERE invoice_no = v_invoice AND reversed_at IS NULL;

  RETURN jsonb_build_object('restored', v_count, 'found', true);
END;
$$;


-- ----------------------------------------------------------------------------
-- L6. Permissions (same model as the rest of the app)
-- ----------------------------------------------------------------------------
GRANT ALL ON public.product_price_tiers, public.loose_sale_tracking TO anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.rnr_save_stock_items(UUID, JSONB, TEXT),
  public.rnr_record_sale(JSONB, JSONB, TEXT),
  public.rnr_adjust_stock(UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT),
  public.rnr_void_sale(TEXT, TEXT, TEXT)
TO anon, authenticated;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['product_price_tiers', 'loose_sale_tracking'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "Allow all" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Allow all" ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

-- Quick check:
--   SELECT created_at, invoice_no, product_name, qty_base, revenue, cost_amount, gross_profit, stock_after
--   FROM loose_sale_tracking ORDER BY created_at DESC LIMIT 20;
