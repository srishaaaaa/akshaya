-- ============================================================================
-- AKSHAYA PRODUCTS - LOOSE + PACKAGED INVENTORY
-- 2026-12-11
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again. ADDITIVE ONLY: no table, column, product, order or stock
-- log is dropped or deleted. Existing products are copied into the new
-- "selling options" table; their old columns are left exactly as they were.
--
-- BEFORE RUNNING ON A DATABASE WITH REAL DATA: take a backup first
--   (Supabase -> Database -> Backups, or Table Editor -> export products,
--    orders, order_items, inventory_logs as CSV).
--
-- What it adds
--   K1. product_stock_items  one row per selling option of a product
--                            (Loose, or one package size such as 100 g Pack)
--   K2. inventory_logs       extra columns so every movement records the option,
--                            type, quantity + unit, before / after, reference,
--                            user, notes, and a retry-safe key
--   K3. stock_conversions    packing runs (loose -> packs), one row per run
--   K4. order_items          decimal quantity (for 0.375 kg) + link to the option
--   K5. orders.invoice_no    unique (only if there are no duplicates already)
--   K6. Functions (all-or-nothing, row-locked, retry-safe):
--         rnr_save_stock_items  add / edit a product's selling options (opening stock)
--         rnr_record_sale       save a bill + its lines + take stock off, in ONE transaction
--         rnr_adjust_stock      supplier receipt, customer / supplier return, damage, recount
--         rnr_pack_stock        convert loose stock into packs
--   K7. Copies existing products / size variants into product_stock_items
--
-- Units: weight is stored in milligrams, volume in millilitres, packs as whole
-- numbers. Weight and volume are never converted into each other.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- K0. Unit helper: base units in one unit (mg for weight, ml for volume, 1 for counts)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_unit_factor(p_unit TEXT)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(p_unit)
    WHEN 'mg' THEN 1
    WHEN 'g'  THEN 1000
    WHEN 'kg' THEN 1000000
    WHEN 'ml' THEN 1
    WHEN 'l'  THEN 1000
    WHEN 'piece' THEN 1
    WHEN 'packet' THEN 1
    WHEN 'bottle' THEN 1
    WHEN 'box' THEN 1
    ELSE NULL
  END::NUMERIC;
$$;

CREATE OR REPLACE FUNCTION public.rnr_unit_measure(p_unit TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN lower(p_unit) IN ('mg', 'g', 'kg') THEN 'WEIGHT'
    WHEN lower(p_unit) IN ('ml', 'l') THEN 'VOLUME'
    WHEN lower(p_unit) IN ('piece', 'packet', 'bottle', 'box') THEN 'COUNT'
    ELSE NULL
  END;
$$;


-- Readable quantity for messages: 475000 mg of a kg item -> "0.475 kg"; 3 packs -> "3 packs".
CREATE OR REPLACE FUNCTION public.rnr_fmt_qty(p_qty NUMERIC, p_sell_type TEXT, p_unit TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN upper(p_sell_type) = 'LOOSE' AND public.rnr_unit_factor(p_unit) IS NOT NULL
      THEN trim(to_char(p_qty / public.rnr_unit_factor(p_unit), 'FM999999990.###'))
           || ' ' || CASE WHEN lower(p_unit) = 'l' THEN 'L' ELSE lower(p_unit) END
    ELSE trim(to_char(p_qty, 'FM999999990')) || CASE WHEN p_qty = 1 THEN ' pack' ELSE ' packs' END
  END;
$$;

-- ----------------------------------------------------------------------------
-- K1. SELLING OPTIONS (sellable inventory variants of a parent product)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_stock_items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id        UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  sell_type         TEXT NOT NULL CHECK (sell_type IN ('LOOSE', 'PACKAGED')),
  -- LOOSE: the unit it is priced / shown in (kg, g, L, ml...).
  -- PACKAGED: the unit of the pack size (100 "g", 1 "l", 10 "piece").
  unit              TEXT NOT NULL CHECK (unit IN ('mg', 'g', 'kg', 'ml', 'l', 'piece', 'packet', 'bottle', 'box')),
  pack_size         NUMERIC(14,3),
  pack_type         TEXT,                                   -- packet | bottle | box | jar | pouch | piece
  label             TEXT,                                   -- optional display name ("Gift Box")
  -- LOOSE: base units (mg for weight, ml for volume). PACKAGED: number of packs.
  stock_qty         NUMERIC(18,3) NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  low_stock_qty     NUMERIC(18,3) NOT NULL DEFAULT 0 CHECK (low_stock_qty >= 0),
  -- LOOSE: per `unit` (₹ per kg). PACKAGED: per pack.
  cost_price        NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  selling_price     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  barcode           TEXT,
  show_in_billing   BOOLEAN NOT NULL DEFAULT true,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  legacy_variant_id TEXT,                                   -- id inside products.variants it was copied from
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT psi_loose_has_no_barcode CHECK (sell_type <> 'LOOSE' OR barcode IS NULL),
  CONSTRAINT psi_loose_by_weight_or_volume CHECK (sell_type <> 'LOOSE' OR unit IN ('mg', 'g', 'kg', 'ml', 'l')),
  CONSTRAINT psi_pack_has_size CHECK (sell_type <> 'PACKAGED' OR (pack_size IS NOT NULL AND pack_size > 0)),
  CONSTRAINT psi_pack_whole_numbers CHECK (sell_type <> 'PACKAGED' OR (stock_qty = trunc(stock_qty) AND low_stock_qty = trunc(low_stock_qty))),
  CONSTRAINT psi_barcode_format CHECK (barcode IS NULL OR barcode ~ '^[A-Z0-9_-]{4,32}$')
);

-- One barcode identifies exactly one selling option.
CREATE UNIQUE INDEX IF NOT EXISTS uq_psi_barcode ON public.product_stock_items (upper(barcode)) WHERE barcode IS NOT NULL;
-- At most one active Loose option per product.
CREATE UNIQUE INDEX IF NOT EXISTS uq_psi_one_loose ON public.product_stock_items (product_id) WHERE sell_type = 'LOOSE' AND is_active;
CREATE INDEX IF NOT EXISTS idx_psi_product ON public.product_stock_items (product_id);

DROP TRIGGER IF EXISTS trg_psi_updated_at ON public.product_stock_items;
CREATE TRIGGER trg_psi_updated_at
  BEFORE UPDATE ON public.product_stock_items
  FOR EACH ROW EXECUTE FUNCTION public.refresh_updated_at_column();


-- ----------------------------------------------------------------------------
-- K3. PACKING RUNS (loose -> packs)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_conversions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id       UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  loose_item_id    UUID NOT NULL REFERENCES public.product_stock_items(id) ON DELETE RESTRICT,
  pack_item_id     UUID NOT NULL REFERENCES public.product_stock_items(id) ON DELETE RESTRICT,
  packs            INTEGER NOT NULL CHECK (packs > 0),
  loose_qty        NUMERIC(18,3) NOT NULL CHECK (loose_qty > 0),  -- base units taken off loose stock
  loose_before     NUMERIC(18,3) NOT NULL,
  loose_after      NUMERIC(18,3) NOT NULL,
  packs_before     NUMERIC(18,3) NOT NULL,
  packs_after      NUMERIC(18,3) NOT NULL,
  actor            TEXT,
  notes            TEXT,
  idempotency_key  TEXT UNIQUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ----------------------------------------------------------------------------
-- K2. STOCK MOVEMENT LOG: extra columns on the existing inventory_logs table
-- (old rows keep working; old_quantity / new_quantity stay for them)
-- ----------------------------------------------------------------------------
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS stock_item_id   UUID REFERENCES public.product_stock_items(id) ON DELETE RESTRICT;
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS movement_type   TEXT;
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS sell_type       TEXT;
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS quantity        NUMERIC(18,3);  -- signed change, base units
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS qty_before      NUMERIC(18,3);
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS qty_after       NUMERIC(18,3);
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS unit            TEXT;           -- mg | ml | pack
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS product_name    TEXT;
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS item_label      TEXT;
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS actor           TEXT;
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS notes           TEXT;
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS conversion_id   UUID REFERENCES public.stock_conversions(id) ON DELETE RESTRICT;
ALTER TABLE public.inventory_logs ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_logs_idem ON public.inventory_logs (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_logs_item ON public.inventory_logs (stock_item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_logs_created ON public.inventory_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_logs_reference ON public.inventory_logs (reference_id);


-- ----------------------------------------------------------------------------
-- K4. ORDER LINES: decimal quantities + link to the selling option
-- INTEGER -> NUMERIC keeps every existing value exactly (widening only).
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'order_items' AND column_name = 'quantity'
      AND data_type IN ('integer', 'bigint', 'smallint')
  ) THEN
    ALTER TABLE public.order_items ALTER COLUMN quantity TYPE NUMERIC(14,3);
  END IF;
END $$;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS stock_item_id UUID REFERENCES public.product_stock_items(id) ON DELETE RESTRICT;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS sell_type     TEXT;
CREATE INDEX IF NOT EXISTS idx_order_items_stock_item ON public.order_items (stock_item_id);


-- ----------------------------------------------------------------------------
-- K5. One bill per invoice number (protects against double-saving a sale)
-- Skipped with a notice if duplicates already exist; the sale function also
-- serialises by invoice number, so it stays safe either way.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_orders_invoice_no'
  ) THEN
    IF EXISTS (
      SELECT invoice_no FROM public.orders WHERE invoice_no IS NOT NULL GROUP BY invoice_no HAVING COUNT(*) > 1
    ) THEN
      RAISE NOTICE 'orders has duplicate invoice numbers; unique index uq_orders_invoice_no was NOT created.';
    ELSE
      CREATE UNIQUE INDEX uq_orders_invoice_no ON public.orders (invoice_no) WHERE invoice_no IS NOT NULL;
    END IF;
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- K6a. Write one movement row (internal helper)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_log_movement(
  p_item          public.product_stock_items,
  p_type          TEXT,
  p_before        NUMERIC,
  p_after         NUMERIC,
  p_reference     TEXT,
  p_notes         TEXT,
  p_actor         TEXT,
  p_key           TEXT,
  p_conversion_id UUID DEFAULT NULL
)
RETURNS public.inventory_logs
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_name  TEXT;
  v_label TEXT;
  v_row   public.inventory_logs;
BEGIN
  SELECT name INTO v_name FROM public.products WHERE id = p_item.product_id;
  v_label := COALESCE(NULLIF(trim(p_item.label), ''),
    CASE WHEN p_item.sell_type = 'LOOSE' THEN 'Loose'
         ELSE trim(to_char(p_item.pack_size, 'FM999999990.###')) || ' ' ||
              CASE WHEN p_item.unit = 'l' THEN 'L' ELSE p_item.unit END || ' ' ||
              initcap(COALESCE(NULLIF(p_item.pack_type, ''), 'pack'))
    END);
  INSERT INTO public.inventory_logs (
    product_id, stock_item_id, movement_type, sell_type, quantity, qty_before, qty_after, unit,
    product_name, item_label, actor, notes, reference_id, idempotency_key, conversion_id,
    -- legacy columns (whole numbers only; kept for older screens)
    old_quantity, new_quantity, adjustment, reason
  ) VALUES (
    p_item.product_id::text, p_item.id, p_type, p_item.sell_type, p_after - p_before, p_before, p_after,
    CASE WHEN p_item.sell_type = 'PACKAGED' THEN 'pack'
         WHEN public.rnr_unit_measure(p_item.unit) = 'VOLUME' THEN 'ml' ELSE 'mg' END,
    v_name, v_label, NULLIF(trim(COALESCE(p_actor, '')), ''), NULLIF(trim(COALESCE(p_notes, '')), ''),
    NULLIF(trim(COALESCE(p_reference, '')), ''), p_key, p_conversion_id,
    CASE WHEN p_item.sell_type = 'PACKAGED' THEN p_before::INTEGER END,
    CASE WHEN p_item.sell_type = 'PACKAGED' THEN p_after::INTEGER END,
    CASE WHEN p_item.sell_type = 'PACKAGED' THEN (p_after - p_before)::INTEGER ELSE 0 END,
    p_type || ': [' || v_label || '] ' || COALESCE(p_notes, '')
  ) RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;


-- ----------------------------------------------------------------------------
-- K6b. Add / edit a product's selling options.
-- p_items: [{ id?, sell_type, unit, pack_size?, pack_type?, label?, cost_price,
--            selling_price, low_stock_qty (base units), opening_qty (base units, new only),
--            show_in_billing, sort_order }]
-- Existing options keep their stock and barcode (stock changes go through
-- rnr_adjust_stock). Options left out are switched off, only when their stock is 0.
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
  v_item    public.product_stock_items;
  v_keep    UUID[] := ARRAY[]::UUID[];
  v_type    TEXT;
  v_unit    TEXT;
  v_open    NUMERIC;
  v_size    NUMERIC;
  v_id      UUID;
BEGIN
  PERFORM 1 FROM public.products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCT_NOT_FOUND: Product % not found', p_product_id;
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'INVALID_OPTIONS: Add at least one selling option (Loose or a package size).';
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
    IF v_type NOT IN ('LOOSE', 'PACKAGED') THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: Selling type must be Loose or Packaged.';
    END IF;
    IF public.rnr_unit_factor(v_unit) IS NULL THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: Unknown unit "%".', v_unit;
    END IF;
    IF v_open < 0 OR COALESCE((v_el->>'selling_price')::NUMERIC, 0) < 0 OR COALESCE((v_el->>'cost_price')::NUMERIC, 0) < 0
       OR COALESCE((v_el->>'low_stock_qty')::NUMERIC, 0) < 0 THEN
      RAISE EXCEPTION 'INVALID_OPTIONS: Quantities and prices cannot be negative.';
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
        is_active       = true
      WHERE id = v_id;
    ELSE
      IF v_type = 'PACKAGED' AND v_open <> trunc(v_open) THEN
        RAISE EXCEPTION 'INVALID_OPTIONS: Opening packs must be a whole number.';
      END IF;
      INSERT INTO public.product_stock_items (
        product_id, sell_type, unit, pack_size, pack_type, label, stock_qty, low_stock_qty,
        cost_price, selling_price, show_in_billing, sort_order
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
        COALESCE((v_el->>'sort_order')::INTEGER, 0)
      ) RETURNING * INTO v_item;
      IF v_open > 0 THEN
        PERFORM public.rnr_log_movement(v_item, 'OPENING', 0, v_open, NULL, 'Opening stock', p_actor, NULL);
      END IF;
    END IF;
  END LOOP;

  RETURN QUERY SELECT * FROM public.product_stock_items WHERE product_id = p_product_id AND is_active ORDER BY sort_order, created_at;
END;
$$;


-- ----------------------------------------------------------------------------
-- K6c. Save a bill and take its stock off, all-or-nothing.
--   p_order : the orders row as JSON (only columns that exist are used)
--   p_items : [{ product_id?, stock_item_id?, sell_type?, name, quantity, unit, base_price, line_total }]
--             LOOSE lines: quantity is in `unit` (0.1 with unit "kg" = 100 g).
--             PACKAGED lines: quantity is a whole number of packs.
-- Retry-safe: the same invoice_no never saves twice or deducts twice.
-- Concurrency-safe: stock rows are locked in a fixed order and checked before
-- any change, so two counters can never sell the same stock twice.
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
  v_need     RECORD;
  v_after    NUMERIC;
  v_errors   TEXT[] := ARRAY[]::TEXT[];
  v_pname    TEXT;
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

  -- Work out what each selling option needs (base units), validating every line.
  CREATE TEMP TABLE IF NOT EXISTS rnr_sale_need (stock_item_id UUID PRIMARY KEY, need NUMERIC) ON COMMIT DROP;
  TRUNCATE rnr_sale_need;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF COALESCE((v_line->>'quantity')::NUMERIC, 0) <= 0 THEN
      RAISE EXCEPTION 'INVALID_SALE: "%" needs a quantity greater than 0.', COALESCE(v_line->>'name', 'Item');
    END IF;
    IF NULLIF(v_line->>'stock_item_id', '') IS NULL THEN
      CONTINUE; -- custom / free-text line: no stock to take
    END IF;
    SELECT * INTO v_item FROM public.product_stock_items WHERE id = (v_line->>'stock_item_id')::UUID;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_SALE: "%" is no longer in inventory. Refresh billing and try again.', COALESCE(v_line->>'name', 'Item');
    END IF;
    IF v_item.sell_type = 'LOOSE' THEN
      IF public.rnr_unit_measure(v_line->>'unit') IS DISTINCT FROM public.rnr_unit_measure(v_item.unit) THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" is sold by %, not by "%".', COALESCE(v_line->>'name', 'Item'),
          lower(public.rnr_unit_measure(v_item.unit)), COALESCE(v_line->>'unit', '?');
      END IF;
      INSERT INTO rnr_sale_need VALUES (v_item.id, round((v_line->>'quantity')::NUMERIC * public.rnr_unit_factor(v_line->>'unit'), 3))
      ON CONFLICT (stock_item_id) DO UPDATE SET need = rnr_sale_need.need + EXCLUDED.need;
    ELSE
      IF (v_line->>'quantity')::NUMERIC <> trunc((v_line->>'quantity')::NUMERIC) THEN
        RAISE EXCEPTION 'INVALID_SALE: "%" is sold in whole packs.', COALESCE(v_line->>'name', 'Item');
      END IF;
      INSERT INTO rnr_sale_need VALUES (v_item.id, (v_line->>'quantity')::NUMERIC)
      ON CONFLICT (stock_item_id) DO UPDATE SET need = rnr_sale_need.need + EXCLUDED.need;
    END IF;
  END LOOP;

  -- Lock in a fixed order (no deadlocks), then check everything before changing anything.
  FOR v_need IN
    SELECT n.stock_item_id, n.need FROM rnr_sale_need n ORDER BY n.stock_item_id
  LOOP
    SELECT * INTO v_item FROM public.product_stock_items WHERE id = v_need.stock_item_id FOR UPDATE;
    SELECT name INTO v_pname FROM public.products WHERE id = v_item.product_id;
    IF NOT v_item.is_active THEN
      v_errors := v_errors || format('%s (%s) is no longer sold', v_pname, COALESCE(v_item.label, lower(v_item.sell_type)));
    ELSIF v_item.stock_qty < v_need.need THEN
      v_errors := v_errors || format('%s – %s: needs %s, only %s in stock',
        v_pname,
        COALESCE(v_item.label, CASE WHEN v_item.sell_type = 'LOOSE' THEN 'Loose' ELSE trim(to_char(v_item.pack_size, 'FM999999990.###')) || ' ' || v_item.unit || ' pack' END),
        CASE WHEN v_item.sell_type = 'LOOSE'
             THEN trim(to_char(v_need.need / public.rnr_unit_factor(v_item.unit), 'FM999999990.###')) || ' ' || v_item.unit
             ELSE v_need.need::INTEGER::TEXT END,
        CASE WHEN v_item.sell_type = 'LOOSE'
             THEN trim(to_char(v_item.stock_qty / public.rnr_unit_factor(v_item.unit), 'FM999999990.###')) || ' ' || v_item.unit
             ELSE v_item.stock_qty::INTEGER::TEXT END);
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

  -- Bill lines.
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.order_items (
      order_id, product_id, product_name, name, quantity, unit, base_price, line_total,
      snapshot_name, snapshot_price, stock_item_id, sell_type
    ) VALUES (
      v_order.id,
      NULLIF(v_line->>'product_id', ''),
      v_line->>'name',
      v_line->>'name',
      (v_line->>'quantity')::NUMERIC,
      COALESCE(NULLIF(v_line->>'unit', ''), 'piece'),
      COALESCE((v_line->>'base_price')::NUMERIC, 0),
      COALESCE((v_line->>'line_total')::NUMERIC, round((v_line->>'quantity')::NUMERIC * COALESCE((v_line->>'base_price')::NUMERIC, 0), 2)),
      v_line->>'name',
      COALESCE((v_line->>'base_price')::NUMERIC, 0),
      NULLIF(v_line->>'stock_item_id', '')::UUID,
      NULLIF(v_line->>'sell_type', '')
    );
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
-- K6d. Stock adjustments: supplier receipt, returns, damage, recount.
--   p_type: PURCHASE | CUSTOMER_RETURN | SUPPLIER_RETURN | DAMAGE | CORRECTION
--   p_qty : base units (mg / ml / packs). For CORRECTION it is the exact new stock.
--   p_key : retry key; the same key never applies twice.
-- A customer return against an invoice cannot exceed what that invoice sold
-- (minus earlier returns).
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
  v_type   TEXT := upper(COALESCE(p_type, ''));
  v_item   public.product_stock_items;
  v_after  NUMERIC;
  v_log    public.inventory_logs;
  v_sold   NUMERIC;
  v_back   NUMERIC;
  v_order  UUID;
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

  IF v_type = 'CUSTOMER_RETURN' AND NULLIF(trim(COALESCE(p_reference, '')), '') IS NOT NULL THEN
    SELECT id INTO v_order FROM public.orders WHERE invoice_no = trim(p_reference) LIMIT 1;
    IF v_order IS NOT NULL THEN
      SELECT COALESCE(SUM(CASE WHEN v_item.sell_type = 'LOOSE'
                               THEN oi.quantity * public.rnr_unit_factor(oi.unit)
                               ELSE oi.quantity END), 0)
        INTO v_sold
      FROM public.order_items oi
      WHERE oi.order_id = v_order AND oi.stock_item_id = v_item.id;
      SELECT COALESCE(SUM(quantity), 0) INTO v_back
      FROM public.inventory_logs
      WHERE stock_item_id = v_item.id AND movement_type = 'CUSTOMER_RETURN' AND reference_id = trim(p_reference);
      IF v_sold = 0 THEN
        RAISE EXCEPTION 'INVALID_ADJUSTMENT: Invoice % did not sell this item.', trim(p_reference);
      END IF;
      IF v_back + p_qty > v_sold THEN
        RAISE EXCEPTION 'INVALID_ADJUSTMENT: Invoice % sold % and % was already returned; this return is too large.',
          trim(p_reference),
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
  RETURN jsonb_build_object('movement', to_jsonb(v_log), 'duplicate', false);
END;
$$;


-- ----------------------------------------------------------------------------
-- K6e. Packing: turn loose stock into packs of the same product, all-or-nothing.
-- Ten 100 g packets take 1 kg off loose and add 10 packs; total weight is unchanged.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_pack_stock(
  p_loose_item_id UUID,
  p_pack_item_id  UUID,
  p_packs         INTEGER,
  p_notes         TEXT DEFAULT NULL,
  p_actor         TEXT DEFAULT NULL,
  p_key           TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_loose  public.product_stock_items;
  v_pack   public.product_stock_items;
  v_need   NUMERIC;
  v_conv   public.stock_conversions;
BEGIN
  IF p_key IS NOT NULL THEN
    SELECT * INTO v_conv FROM public.stock_conversions WHERE idempotency_key = p_key;
    IF FOUND THEN
      RETURN jsonb_build_object('conversion', to_jsonb(v_conv), 'duplicate', true);
    END IF;
  END IF;
  IF p_packs IS NULL OR p_packs <= 0 THEN
    RAISE EXCEPTION 'INVALID_PACKING: Enter how many packs to make (a whole number above 0).';
  END IF;

  -- Lock both rows in a fixed order.
  PERFORM 1 FROM public.product_stock_items WHERE id IN (p_loose_item_id, p_pack_item_id) ORDER BY id FOR UPDATE;
  SELECT * INTO v_loose FROM public.product_stock_items WHERE id = p_loose_item_id;
  SELECT * INTO v_pack  FROM public.product_stock_items WHERE id = p_pack_item_id;
  IF v_loose.id IS NULL OR v_pack.id IS NULL THEN
    RAISE EXCEPTION 'INVALID_PACKING: Selling option not found; refresh and try again.';
  END IF;
  IF v_loose.sell_type <> 'LOOSE' OR v_pack.sell_type <> 'PACKAGED' THEN
    RAISE EXCEPTION 'INVALID_PACKING: Pick the Loose stock and a package size.';
  END IF;
  IF v_loose.product_id <> v_pack.product_id THEN
    RAISE EXCEPTION 'INVALID_PACKING: Loose stock and packs must belong to the same product.';
  END IF;
  IF NOT v_loose.is_active OR NOT v_pack.is_active THEN
    RAISE EXCEPTION 'INVALID_PACKING: One of these options is switched off.';
  END IF;
  IF public.rnr_unit_measure(v_pack.unit) IS DISTINCT FROM public.rnr_unit_measure(v_loose.unit) THEN
    RAISE EXCEPTION 'INVALID_PACKING: A % pack cannot be filled from loose stock measured in %.', v_pack.unit, v_loose.unit;
  END IF;

  v_need := round(p_packs * v_pack.pack_size * public.rnr_unit_factor(v_pack.unit), 3);
  IF v_loose.stock_qty < v_need THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK: Packing % needs % % of loose stock; only % % is available.',
      p_packs,
      trim(to_char(v_need / public.rnr_unit_factor(v_loose.unit), 'FM999999990.###')), v_loose.unit,
      trim(to_char(v_loose.stock_qty / public.rnr_unit_factor(v_loose.unit), 'FM999999990.###')), v_loose.unit;
  END IF;

  INSERT INTO public.stock_conversions (
    product_id, loose_item_id, pack_item_id, packs, loose_qty,
    loose_before, loose_after, packs_before, packs_after, actor, notes, idempotency_key
  ) VALUES (
    v_loose.product_id, v_loose.id, v_pack.id, p_packs, v_need,
    v_loose.stock_qty, v_loose.stock_qty - v_need, v_pack.stock_qty, v_pack.stock_qty + p_packs,
    NULLIF(trim(COALESCE(p_actor, '')), ''), NULLIF(trim(COALESCE(p_notes, '')), ''), p_key
  ) RETURNING * INTO v_conv;

  UPDATE public.product_stock_items SET stock_qty = v_conv.loose_after WHERE id = v_loose.id;
  UPDATE public.product_stock_items SET stock_qty = v_conv.packs_after WHERE id = v_pack.id;
  PERFORM public.rnr_log_movement(v_loose, 'PACK_OUT', v_conv.loose_before, v_conv.loose_after, v_conv.id::TEXT, p_notes, p_actor,
    CASE WHEN p_key IS NULL THEN NULL ELSE p_key || ':out' END, v_conv.id);
  PERFORM public.rnr_log_movement(v_pack, 'PACK_IN', v_conv.packs_before, v_conv.packs_after, v_conv.id::TEXT, p_notes, p_actor,
    CASE WHEN p_key IS NULL THEN NULL ELSE p_key || ':in' END, v_conv.id);

  RETURN jsonb_build_object('conversion', to_jsonb(v_conv), 'duplicate', false);
END;
$$;


-- ----------------------------------------------------------------------------
-- K6f. Barcodes: give one packaged option a code (never a loose one), uniquely.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_assign_barcode(p_item_id UUID, p_barcode TEXT)
RETURNS public.product_stock_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code  TEXT := upper(trim(COALESCE(p_barcode, '')));
  v_item  public.product_stock_items;
  v_other public.product_stock_items;
  v_name  TEXT;
BEGIN
  IF v_code !~ '^[A-Z0-9_-]{4,32}$' THEN
    RAISE EXCEPTION 'INVALID_BARCODE: "%" is not a valid item code (4-32 letters, numbers, - or _).', p_barcode;
  END IF;
  SELECT * INTO v_item FROM public.product_stock_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_BARCODE: Selling option not found; refresh and try again.';
  END IF;
  IF v_item.sell_type = 'LOOSE' THEN
    RAISE EXCEPTION 'INVALID_BARCODE: Loose products are sold by weight or volume and never get a barcode.';
  END IF;
  IF v_item.barcode IS NOT NULL AND upper(v_item.barcode) = v_code THEN
    RETURN v_item;
  END IF;
  SELECT * INTO v_other FROM public.product_stock_items WHERE upper(barcode) = v_code AND id <> v_item.id LIMIT 1;
  IF FOUND THEN
    SELECT name INTO v_name FROM public.products WHERE id = v_other.product_id;
    RAISE EXCEPTION 'INVALID_BARCODE: Code % is already used by "%".', v_code, v_name;
  END IF;
  UPDATE public.product_stock_items SET barcode = v_code WHERE id = v_item.id RETURNING * INTO v_item;
  RETURN v_item;
END;
$$;


-- ----------------------------------------------------------------------------
-- K7. Copy existing products into selling options (once per product).
--   A product with size / colour variants -> one PACKAGED option per variant
--   (1 piece each, keeping its price, cost, stock, alert and barcode).
--   A product without variants -> one PACKAGED option "1 piece".
-- Nothing is removed from products; their old columns stay as they were.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  p   RECORD;
  v   JSONB;
  n   INTEGER;
  code TEXT;
BEGIN
  FOR p IN
    SELECT * FROM public.products pr
    WHERE COALESCE(pr.item_type, 'product') <> 'service'
      AND NOT EXISTS (SELECT 1 FROM public.product_stock_items s WHERE s.product_id = pr.id)
  LOOP
    n := 0;
    IF jsonb_typeof(p.variants) = 'array' AND jsonb_array_length(p.variants) > 0 THEN
      FOR v IN SELECT * FROM jsonb_array_elements(p.variants) LOOP
        IF NULLIF(trim(COALESCE(v->>'name', '')), '') IS NULL THEN CONTINUE; END IF;
        n := n + 1;
        code := upper(NULLIF(trim(COALESCE(v->>'barcode', '')), ''));
        IF code IS NOT NULL AND (code !~ '^[A-Z0-9_-]{4,32}$'
            OR EXISTS (SELECT 1 FROM public.product_stock_items s WHERE upper(s.barcode) = code)) THEN
          code := NULL;
        END IF;
        INSERT INTO public.product_stock_items (
          product_id, sell_type, unit, pack_size, pack_type, label, stock_qty, low_stock_qty,
          cost_price, selling_price, barcode, show_in_billing, is_active, sort_order, legacy_variant_id
        ) VALUES (
          p.id, 'PACKAGED', 'piece', 1, 'piece', trim(v->>'name'),
          GREATEST(0, floor(COALESCE(NULLIF(v->>'stock', '')::NUMERIC, 0))),
          GREATEST(0, floor(COALESCE(NULLIF(v->>'lowStockAlert', '')::NUMERIC, 0))),
          GREATEST(0, COALESCE(NULLIF(v->>'cost', '')::NUMERIC, p.purchase_price, 0)),
          GREATEST(0, COALESCE(NULLIF(v->>'price', '')::NUMERIC, p.price, 0)),
          code, COALESCE(p.show_in_billing, true), COALESCE(p.is_active, true), n, v->>'id'
        );
      END LOOP;
    END IF;
    IF n = 0 THEN
      code := upper(NULLIF(trim(COALESCE(p.barcode, '')), ''));
      IF code IS NOT NULL AND (code !~ '^[A-Z0-9_-]{4,32}$'
          OR EXISTS (SELECT 1 FROM public.product_stock_items s WHERE upper(s.barcode) = code)) THEN
        code := NULL;
      END IF;
      INSERT INTO public.product_stock_items (
        product_id, sell_type, unit, pack_size, pack_type, label, stock_qty, low_stock_qty,
        cost_price, selling_price, barcode, show_in_billing, is_active
      ) VALUES (
        p.id, 'PACKAGED', 'piece', 1, 'piece', NULL,
        GREATEST(0, COALESCE(p.stock_quantity, p.stock, 0)),
        GREATEST(0, COALESCE(p.low_stock_alert, 0)),
        GREATEST(0, COALESCE(p.purchase_price, 0)),
        GREATEST(0, COALESCE(p.price, p.offer_price, 0)),
        code, COALESCE(p.show_in_billing, true), COALESCE(p.is_active, true)
      );
    END IF;
  END LOOP;
END $$;


-- ----------------------------------------------------------------------------
-- K8. Permissions (same model as the rest of the app: anon key + passcode screens)
-- ----------------------------------------------------------------------------
GRANT ALL ON public.product_stock_items, public.stock_conversions TO anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.rnr_unit_factor(TEXT), public.rnr_unit_measure(TEXT), public.rnr_fmt_qty(NUMERIC, TEXT, TEXT),
  public.rnr_save_stock_items(UUID, JSONB, TEXT),
  public.rnr_record_sale(JSONB, JSONB, TEXT),
  public.rnr_adjust_stock(UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT),
  public.rnr_pack_stock(UUID, UUID, INTEGER, TEXT, TEXT, TEXT),
  public.rnr_assign_barcode(UUID, TEXT)
TO anon, authenticated;
-- The movement helper is internal only.
REVOKE ALL ON FUNCTION public.rnr_log_movement(public.product_stock_items, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['product_stock_items', 'stock_conversions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "Allow all" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Allow all" ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;

-- Ask the API to pick up the new tables / functions straight away.
NOTIFY pgrst, 'reload schema';

-- Quick check:
--   SELECT p.name, s.sell_type, s.unit, s.pack_size, s.stock_qty, s.selling_price
--   FROM product_stock_items s JOIN products p ON p.id = s.product_id ORDER BY p.name;
