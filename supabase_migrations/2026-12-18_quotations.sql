-- ============================================================================
-- AKSHAYA PRODUCTS - QUOTATIONS
-- 2026-12-18   (run AFTER 2026-12-16_variant_images.sql)
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again. ADDITIVE ONLY: nothing is dropped or deleted and no
-- product, bill, stock, customer or log row is changed.
--
-- BEFORE RUNNING ON A DATABASE WITH REAL DATA: take a backup first.
--
-- What it adds
--   N1. quotation_no_seq      numbers QT00000001, QT00000002 ... (never reused, never duplicated)
--   N2. quotations            one row per quotation: customer, dates, GST settings, totals, status,
--                             and, once converted, the invoice it became (converted_order_id / _invoice_no)
--   N3. quotation_items       the quotation lines (same product / variant / loose size links a bill line has)
--   N4. rnr_save_quotation    create or edit a quotation. Checks every amount, quantity and date and works
--                             the totals out itself. NEVER touches stock, bills, credits or analytics.
--   N5. rnr_convert_quotation turns a quotation into a normal invoice in ONE transaction: locks the
--                             quotation, refuses a second conversion, saves the bill through the existing
--                             rnr_record_sale (stock check + deduction, row-locked, idempotent by invoice_no)
--                             and marks the quotation CONVERTED. If anything fails nothing is saved and no
--                             stock is taken.
--   N6. Permissions: the app may READ the quotation tables; it can only WRITE them through N4 / N5.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- N1 + N2 + N3. Tables
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.quotation_no_seq START 1;

CREATE TABLE IF NOT EXISTS public.quotations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_no        TEXT NOT NULL UNIQUE
                        DEFAULT ('QT' || lpad(nextval('public.quotation_no_seq')::TEXT, 8, '0')),
  customer_name       TEXT NOT NULL DEFAULT '',
  phone               TEXT NOT NULL DEFAULT '',
  address             TEXT,
  customer_gstin      TEXT,                                  -- optional
  quotation_date      DATE NOT NULL DEFAULT CURRENT_DATE,
  valid_until         DATE NOT NULL,
  status              TEXT NOT NULL DEFAULT 'OPEN',          -- OPEN | CONVERTED | CANCELLED
  is_gst              BOOLEAN NOT NULL DEFAULT false,
  gst_percentage      NUMERIC(5,2) NOT NULL DEFAULT 0,
  tax_mode            TEXT NOT NULL DEFAULT 'exclusive',     -- exclusive (GST added) | inclusive
  discount_type       TEXT NOT NULL DEFAULT 'FIXED',         -- FIXED | PERCENT
  discount_value      NUMERIC(12,2) NOT NULL DEFAULT 0,
  subtotal            NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount_amount     NUMERIC(12,2) NOT NULL DEFAULT 0,
  taxable_amount      NUMERIC(12,2) NOT NULL DEFAULT 0,
  gst_amount          NUMERIC(12,2) NOT NULL DEFAULT 0,
  grand_total         NUMERIC(12,2) NOT NULL DEFAULT 0,
  notes               TEXT,
  converted_order_id  UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  converted_invoice_no TEXT,
  converted_at        TIMESTAMPTZ,
  created_by          TEXT,
  updated_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT quotations_no_format   CHECK (quotation_no ~ '^QT[0-9]{8,}$'),
  CONSTRAINT quotations_status_ok   CHECK (status IN ('OPEN', 'CONVERTED', 'CANCELLED')),
  CONSTRAINT quotations_dates_ok    CHECK (valid_until >= quotation_date),
  CONSTRAINT quotations_gst_ok      CHECK (gst_percentage >= 0 AND gst_percentage <= 28),
  CONSTRAINT quotations_tax_mode_ok CHECK (tax_mode IN ('exclusive', 'inclusive')),
  CONSTRAINT quotations_disc_ok     CHECK (discount_type IN ('FIXED', 'PERCENT') AND discount_value >= 0),
  CONSTRAINT quotations_amounts_ok  CHECK (subtotal >= 0 AND discount_amount >= 0 AND gst_amount >= 0 AND grand_total >= 0),
  CONSTRAINT quotations_converted_ok CHECK (status <> 'CONVERTED' OR converted_invoice_no IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_quotations_date ON public.quotations (quotation_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotations_phone ON public.quotations (phone);
-- One quotation can become only one invoice, and one invoice comes from at most one quotation.
CREATE UNIQUE INDEX IF NOT EXISTS uq_quotations_converted_invoice ON public.quotations (converted_invoice_no)
  WHERE converted_invoice_no IS NOT NULL;

DROP TRIGGER IF EXISTS trg_quotations_updated_at ON public.quotations;
CREATE TRIGGER trg_quotations_updated_at BEFORE UPDATE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.refresh_updated_at_column();

CREATE TABLE IF NOT EXISTS public.quotation_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id   UUID NOT NULL REFERENCES public.quotations(id) ON DELETE CASCADE,
  line_no        INTEGER NOT NULL,
  product_id     TEXT,
  stock_item_id  UUID REFERENCES public.product_stock_items(id) ON DELETE SET NULL,
  price_tier_id  UUID REFERENCES public.product_price_tiers(id) ON DELETE SET NULL,
  tier_qty_base  NUMERIC(18,3),
  sell_type      TEXT,                                       -- LOOSE | PACKAGED | NULL (typed item)
  name           TEXT NOT NULL,
  description    TEXT,
  quantity       NUMERIC(14,3) NOT NULL,
  unit           TEXT,
  rate           NUMERIC(12,2) NOT NULL,
  line_total     NUMERIC(12,2) NOT NULL,
  image_url      TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT quotation_items_qty_ok   CHECK (quantity > 0),
  CONSTRAINT quotation_items_rate_ok  CHECK (rate >= 0 AND line_total >= 0),
  CONSTRAINT quotation_items_type_ok  CHECK (sell_type IS NULL OR sell_type IN ('LOOSE', 'PACKAGED')),
  CONSTRAINT quotation_items_image_ok CHECK (image_url IS NULL OR (length(image_url) <= 2048 AND image_url ~* '^https?://')),
  UNIQUE (quotation_id, line_no)
);
CREATE INDEX IF NOT EXISTS idx_quotation_items_q ON public.quotation_items (quotation_id, line_no);

-- ----------------------------------------------------------------------------
-- N4. Create / edit a quotation (no stock, no bill, no credit, no analytics)
--   p_quotation: { id?, customer_name, phone, address?, customer_gstin?, quotation_date, valid_until,
--                  is_gst, gst_percentage, tax_mode, discount_type, discount_value, notes? }
--   p_items    : [{ product_id?, stock_item_id?, price_tier_id?, tier_qty_base?, sell_type?, name,
--                   description?, quantity, unit?, rate, image_url? }]
--   Totals are worked out HERE (same rules as the billing panel), never taken from the browser.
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
  v_idx       INTEGER := 0;
  v_qty       NUMERIC;
  v_rate      NUMERIC;
  v_name      TEXT;
  v_phone     TEXT := regexp_replace(COALESCE(p_quotation->>'phone', ''), '\D', '', 'g');
  v_date      DATE;
  v_valid     DATE;
  v_is_gst    BOOLEAN := COALESCE((p_quotation->>'is_gst')::BOOLEAN, false);
  v_rate_gst  NUMERIC := COALESCE(NULLIF(p_quotation->>'gst_percentage', '')::NUMERIC, 0);
  v_mode      TEXT := lower(COALESCE(NULLIF(p_quotation->>'tax_mode', ''), 'exclusive'));
  v_dtype     TEXT := upper(COALESCE(NULLIF(p_quotation->>'discount_type', ''), 'FIXED'));
  v_dvalue    NUMERIC := COALESCE(NULLIF(p_quotation->>'discount_value', '')::NUMERIC, 0);
  v_sub       NUMERIC := 0;
  v_disc      NUMERIC := 0;
  v_net       NUMERIC;
  v_taxable   NUMERIC;
  v_gst       NUMERIC := 0;
  v_grand     NUMERIC;
  v_item      public.product_stock_items;
  v_tier      public.product_price_tiers;
  v_img       TEXT;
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
  IF length(COALESCE(p_quotation->>'customer_gstin', '')) > 20 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The GSTIN is too long.';
  END IF;
  IF v_mode NOT IN ('exclusive', 'inclusive') THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: Unknown GST mode "%".', v_mode;
  END IF;
  IF v_is_gst AND (v_rate_gst <= 0 OR v_rate_gst > 28) THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The GST rate must be between 0 and 28%%.';
  END IF;
  IF NOT v_is_gst THEN v_rate_gst := 0; END IF;
  IF v_dtype NOT IN ('FIXED', 'PERCENT') OR v_dvalue < 0 OR (v_dtype = 'PERCENT' AND v_dvalue > 100) THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The discount is not valid.';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: Add at least one item to the quotation.';
  END IF;
  IF jsonb_array_length(p_items) > 500 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: A quotation can have at most 500 lines.';
  END IF;

  -- Line checks + subtotal
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_name := trim(COALESCE(v_line->>'name', ''));
    BEGIN
      v_qty  := COALESCE(NULLIF(v_line->>'quantity', '')::NUMERIC, 0);
      v_rate := COALESCE(NULLIF(v_line->>'rate', '')::NUMERIC, -1);
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" has a quantity or rate that is not a number.', COALESCE(NULLIF(v_name, ''), 'An item');
    END;
    IF v_name = '' THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: Every line needs an item name.';
    END IF;
    IF v_qty <= 0 OR v_qty > 1000000 THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" needs a quantity greater than 0.', v_name;
    END IF;
    IF v_rate < 0 OR v_rate > 99999999.99 THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" needs a rate of 0 or more.', v_name;
    END IF;
    IF (NULLIF(v_line->>'price_tier_id', '') IS NOT NULL OR upper(COALESCE(v_line->>'sell_type', '')) = 'PACKAGED')
       AND v_qty <> trunc(v_qty) THEN
      RAISE EXCEPTION 'INVALID_QUOTATION: "%" is sold in whole units; use a whole number.', v_name;
    END IF;
    v_sub := v_sub + v_qty * v_rate;
  END LOOP;
  v_sub := round(v_sub, 2);
  IF v_sub > 99999999.99 THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: The quotation total is too large.';
  END IF;

  -- Totals: discount before GST; GST added (exclusive) or already inside the prices (inclusive).
  v_disc := CASE WHEN v_dtype = 'PERCENT' THEN round(v_sub * v_dvalue / 100, 2) ELSE round(v_dvalue, 2) END;
  v_disc := LEAST(v_sub, GREATEST(0, v_disc));
  v_net := round(v_sub - v_disc, 2);
  v_taxable := v_net;
  IF v_is_gst AND v_rate_gst > 0 AND v_net > 0 THEN
    IF v_mode = 'inclusive' THEN
      v_taxable := round(round(v_net * 100) / (1 + v_rate_gst / 100)) / 100;
      v_gst := round(v_net - v_taxable, 2);
    ELSE
      v_gst := round(v_net * v_rate_gst / 100, 2);
    END IF;
  END IF;
  v_grand := CASE WHEN v_mode = 'exclusive' THEN v_net + v_gst ELSE v_net END;

  IF v_id IS NULL THEN
    INSERT INTO public.quotations (
      customer_name, phone, address, customer_gstin, quotation_date, valid_until, status,
      is_gst, gst_percentage, tax_mode, discount_type, discount_value,
      subtotal, discount_amount, taxable_amount, gst_amount, grand_total, notes, created_by, updated_by
    ) VALUES (
      trim(COALESCE(p_quotation->>'customer_name', '')), v_phone,
      NULLIF(trim(COALESCE(p_quotation->>'address', '')), ''),
      NULLIF(upper(trim(COALESCE(p_quotation->>'customer_gstin', ''))), ''),
      v_date, v_valid, 'OPEN',
      v_is_gst, v_rate_gst, v_mode, v_dtype, v_dvalue,
      v_sub, v_disc, v_taxable, v_gst, v_grand,
      NULLIF(left(trim(COALESCE(p_quotation->>'notes', '')), 2000), ''),
      NULLIF(trim(COALESCE(p_actor, '')), ''), NULLIF(trim(COALESCE(p_actor, '')), '')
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
      customer_gstin = NULLIF(upper(trim(COALESCE(p_quotation->>'customer_gstin', ''))), ''),
      quotation_date = v_date,
      valid_until = v_valid,
      is_gst = v_is_gst, gst_percentage = v_rate_gst, tax_mode = v_mode,
      discount_type = v_dtype, discount_value = v_dvalue,
      subtotal = v_sub, discount_amount = v_disc, taxable_amount = v_taxable, gst_amount = v_gst, grand_total = v_grand,
      notes = NULLIF(left(trim(COALESCE(p_quotation->>'notes', '')), 2000), ''),
      updated_by = NULLIF(trim(COALESCE(p_actor, '')), '')
    WHERE id = v_id
    RETURNING * INTO v_q;
    DELETE FROM public.quotation_items WHERE quotation_id = v_id;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_idx := v_idx + 1;
    v_qty := (v_line->>'quantity')::NUMERIC;
    v_rate := round((v_line->>'rate')::NUMERIC, 2);
    v_item := NULL;
    v_tier := NULL;
    -- Links are kept only when they still point at real inventory rows.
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
      name, description, quantity, unit, rate, line_total, image_url
    ) VALUES (
      v_q.id, v_idx,
      COALESCE(v_item.product_id::TEXT, NULLIF(v_line->>'product_id', '')),
      v_item.id, v_tier.id, v_tier.qty_base,
      CASE WHEN v_item.id IS NOT NULL THEN v_item.sell_type ELSE NULL END,
      left(trim(v_line->>'name'), 200),
      NULLIF(left(trim(COALESCE(v_line->>'description', '')), 500), ''),
      v_qty,
      NULLIF(left(trim(COALESCE(v_line->>'unit', '')), 20), ''),
      v_rate, round(v_qty * v_rate, 2), v_img
    );
  END LOOP;

  RETURN jsonb_build_object(
    'quotation', to_jsonb(v_q),
    'items', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.line_no) FROM public.quotation_items i WHERE i.quotation_id = v_q.id), '[]'::jsonb)
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- N5. Convert a quotation into a normal (tax) invoice, all-or-nothing
--   p_order / p_items / p_actor: exactly what the app sends to rnr_record_sale for a bill.
--   Stock is checked and taken ONLY here, once. A second click (or a retry) never converts twice.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_convert_quotation(
  p_quotation_id UUID,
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
  v_q     public.quotations;
  v_sale  JSONB;
  v_order public.orders;
BEGIN
  -- Lock the quotation: two clicks / two counters wait here, one after the other.
  SELECT * INTO v_q FROM public.quotations WHERE id = p_quotation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: This quotation no longer exists.';
  END IF;
  IF v_q.status = 'CONVERTED' THEN
    SELECT * INTO v_order FROM public.orders WHERE invoice_no = v_q.converted_invoice_no LIMIT 1;
    RETURN jsonb_build_object('order', to_jsonb(v_order), 'duplicate', true,
      'already_converted', true, 'quotation', to_jsonb(v_q));
  END IF;
  IF v_q.status <> 'OPEN' THEN
    RAISE EXCEPTION 'QUOTATION_LOCKED: % is % and cannot be converted.', v_q.quotation_no, lower(v_q.status);
  END IF;

  -- The normal bill path: validates every line, checks stock (row-locked) and takes it off once.
  -- Any error here rolls back the whole call, so the quotation stays OPEN and no stock moves.
  v_sale := public.rnr_record_sale(
    p_order || jsonb_build_object(
      'split_details', COALESCE(p_order->'split_details', '{}'::jsonb) || jsonb_build_object('quotation_no', v_q.quotation_no, 'quotation_id', v_q.id)
    ),
    p_items,
    p_actor
  );
  v_order := jsonb_populate_record(NULL::public.orders, v_sale->'order');

  UPDATE public.quotations SET
    status = 'CONVERTED',
    converted_order_id = v_order.id,
    converted_invoice_no = v_order.invoice_no,
    converted_at = NOW(),
    updated_by = NULLIF(trim(COALESCE(p_actor, '')), '')
  WHERE id = v_q.id
  RETURNING * INTO v_q;

  RETURN v_sale || jsonb_build_object('quotation', to_jsonb(v_q), 'already_converted', false);
END;
$$;

-- ----------------------------------------------------------------------------
-- N6. Permissions: read for the app; writes only through the two functions above
-- ----------------------------------------------------------------------------
ALTER TABLE public.quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotation_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quotations, public.quotation_items FROM anon, authenticated;
GRANT SELECT ON public.quotations, public.quotation_items TO anon, authenticated;
DROP POLICY IF EXISTS "Read quotations" ON public.quotations;
CREATE POLICY "Read quotations" ON public.quotations FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Read quotation items" ON public.quotation_items;
CREATE POLICY "Read quotation items" ON public.quotation_items FOR SELECT TO anon, authenticated USING (true);
REVOKE ALL ON SEQUENCE public.quotation_no_seq FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.rnr_save_quotation(JSONB, JSONB, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rnr_convert_quotation(UUID, JSONB, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rnr_save_quotation(JSONB, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_convert_quotation(UUID, JSONB, JSONB, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Quick check:
--   SELECT quotation_no, customer_name, quotation_date, valid_until, grand_total, status, converted_invoice_no
--   FROM quotations ORDER BY created_at DESC;
