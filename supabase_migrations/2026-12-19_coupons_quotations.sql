-- ============================================================================
-- Akshaya Products POS: coupons that work by their own settings + coupons on quotations
-- 2026-12-19. Run ONCE in the Supabase SQL editor, AFTER a backup. Additive and safe to re-run:
-- no table is dropped, no existing row is changed or deleted.
--
--   O1. quotations: 3 new columns  coupon_code, coupon_percentage, coupon_discount
--   O2. coupon_redemptions: one row per invoice that used a coupon (stops double counting)
--   O3. rnr_coupon_problem():   the coupon rules in one place (active, expiry in India time,
--                               usage limit, "sent only" numbers, minimum order)
--   O4. rnr_coupon_check():     read-only check for the billing / quotation screens
--   O5. rnr_redeem_coupon_for_order(): checks again + counts one use, row-locked
--   O6. rnr_record_sale_with_coupon(): bill + stock + coupon use in ONE transaction
--   O7. rnr_save_quotation():   now saves the coupon (never counts a use)
--   O8. rnr_convert_quotation(): now counts the coupon once, in the same transaction
-- Saving or editing a quotation NEVER uses up a coupon. Only a saved invoice does, once.
-- ============================================================================

-- O1 --------------------------------------------------------------------------
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS coupon_percentage NUMERIC(5,2) NOT NULL DEFAULT 0;
ALTER TABLE public.quotations ADD COLUMN IF NOT EXISTS coupon_discount NUMERIC(12,2) NOT NULL DEFAULT 0;

-- O2 --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id    BIGINT REFERENCES public.coupons(id) ON DELETE SET NULL,
  code         TEXT NOT NULL,
  ref          TEXT NOT NULL UNIQUE,          -- 'SALE:<invoice no>' or 'ADV:<advance order id>'
  invoice_no   TEXT,
  order_id     UUID,
  quotation_id UUID,
  phone        TEXT,
  subtotal     NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount     NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon ON public.coupon_redemptions (coupon_id, created_at DESC);
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coupon_redemptions FROM anon, authenticated;
GRANT SELECT ON public.coupon_redemptions TO anon, authenticated;
DROP POLICY IF EXISTS "Read coupon redemptions" ON public.coupon_redemptions;
CREATE POLICY "Read coupon redemptions" ON public.coupon_redemptions FOR SELECT TO anon, authenticated USING (true);

-- O3 --------------------------------------------------------------------------
-- NULL = the coupon can be used; otherwise the reason it cannot, in plain words.
CREATE OR REPLACE FUNCTION public.rnr_coupon_problem(p_c public.coupons, p_subtotal NUMERIC, p_phone TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;   -- the shop's date, not UTC
  v_phone TEXT := right(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), 10);
BEGIN
  IF p_c.id IS NULL THEN
    RETURN 'This coupon code does not exist.';
  END IF;
  IF NOT COALESCE(p_c.is_active, false) THEN
    RETURN 'This coupon is turned off.';
  END IF;
  -- Valid for the whole expiry day (India time).
  IF p_c.expiry_date IS NOT NULL AND v_today > p_c.expiry_date THEN
    RETURN 'This coupon expired on ' || to_char(p_c.expiry_date, 'DD Mon YYYY') || '.';
  END IF;
  IF COALESCE(p_c.usage_limit, 0) > 0 AND COALESCE(p_c.usage_count, 0) >= p_c.usage_limit THEN
    RETURN 'This coupon is used up (' || p_c.usage_count || ' of ' || p_c.usage_limit || ' uses).';
  END IF;
  IF COALESCE(p_c.sent_only, false) THEN
    IF v_phone = '' THEN
      RETURN 'Enter the customer mobile number: this coupon works only for the numbers it was sent to.';
    END IF;
    IF NOT (v_phone = ANY (COALESCE(p_c.sent_phones, '{}'::TEXT[]))) THEN
      RETURN 'This coupon was not sent to this mobile number.';
    END IF;
  END IF;
  IF COALESCE(p_c.min_order_value, 0) > 0 AND COALESCE(p_subtotal, 0) < p_c.min_order_value THEN
    RETURN 'Minimum order is ₹' || to_char(p_c.min_order_value, 'FM999999990.00')
      || ' (this bill is ₹' || to_char(COALESCE(p_subtotal, 0), 'FM999999990.00') || ').';
  END IF;
  RETURN NULL;
END;
$$;

-- O4 --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_coupon_check(p_code TEXT, p_subtotal NUMERIC, p_phone TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.coupons;
  v_problem TEXT;
BEGIN
  SELECT * INTO v_c FROM public.coupons WHERE upper(code) = upper(trim(COALESCE(p_code, '')));
  v_problem := public.rnr_coupon_problem(v_c, p_subtotal, p_phone);
  IF v_problem IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_problem);
  END IF;
  RETURN jsonb_build_object(
    'ok', true, 'code', v_c.code, 'percentage', v_c.percentage,
    'min_order_value', v_c.min_order_value,
    'discount', round(COALESCE(p_subtotal, 0) * v_c.percentage / 100, 2)
  );
END;
$$;

-- O5 --------------------------------------------------------------------------
-- Called inside the sale / conversion transaction. Locks the coupon row, checks every rule again,
-- refuses a wrong discount amount, and counts exactly one use per invoice (a retry adds nothing).
CREATE OR REPLACE FUNCTION public.rnr_redeem_coupon_for_order(p_order JSONB, p_saved public.orders, p_quotation_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code     TEXT := NULLIF(upper(trim(COALESCE(p_order->>'coupon_code', ''))), '');
  v_ref      TEXT;
  v_c        public.coupons;
  v_problem  TEXT;
  v_subtotal NUMERIC := COALESCE(NULLIF(p_order->>'subtotal', '')::NUMERIC, 0);
  v_given    NUMERIC := COALESCE(NULLIF(p_order->'split_details'->>'coupon_discount', '')::NUMERIC, 0);
  v_expected NUMERIC;
BEGIN
  IF v_code IS NULL THEN
    RETURN jsonb_build_object('redeemed', false);
  END IF;
  v_ref := 'SALE:' || p_saved.invoice_no;
  IF EXISTS (SELECT 1 FROM public.coupon_redemptions WHERE ref = v_ref) THEN
    RETURN jsonb_build_object('redeemed', true, 'duplicate', true);
  END IF;
  SELECT * INTO v_c FROM public.coupons WHERE upper(code) = v_code FOR UPDATE;
  v_problem := public.rnr_coupon_problem(v_c, v_subtotal, p_order->>'phone');
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'COUPON_INVALID: %: %', v_code, v_problem;
  END IF;
  v_expected := round(v_subtotal * v_c.percentage / 100, 2);
  IF abs(v_given - v_expected) > 0.01 THEN
    RAISE EXCEPTION 'COUPON_INVALID: % gives ₹% on this bill (% of ₹%), not ₹%. Apply the coupon again.',
      v_code, to_char(v_expected, 'FM999999990.00'), trim_scale(v_c.percentage) || '%', to_char(v_subtotal, 'FM999999990.00'), to_char(v_given, 'FM999999990.00');
  END IF;
  INSERT INTO public.coupon_redemptions (coupon_id, code, ref, invoice_no, order_id, quotation_id, phone, subtotal, discount)
  VALUES (v_c.id, v_c.code, v_ref, p_saved.invoice_no, p_saved.id, p_quotation_id,
          NULLIF(right(regexp_replace(COALESCE(p_order->>'phone', ''), '\D', '', 'g'), 10), ''), v_subtotal, v_expected);
  UPDATE public.coupons SET usage_count = COALESCE(usage_count, 0) + 1 WHERE id = v_c.id;
  RETURN jsonb_build_object('redeemed', true, 'duplicate', false, 'code', v_c.code, 'discount', v_expected);
END;
$$;

-- O6 --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_record_sale_with_coupon(p_order JSONB, p_items JSONB, p_actor TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale   JSONB;
  v_order  public.orders;
  v_redeem JSONB := jsonb_build_object('redeemed', false);
BEGIN
  v_sale := public.rnr_record_sale(p_order, p_items, p_actor);
  IF NOT COALESCE((v_sale->>'duplicate')::BOOLEAN, false) THEN
    v_order := jsonb_populate_record(NULL::public.orders, v_sale->'order');
    -- Raises if the coupon is not valid: the bill and its stock movement are undone with it.
    v_redeem := public.rnr_redeem_coupon_for_order(p_order, v_order, NULL);
  END IF;
  RETURN v_sale || jsonb_build_object('coupon', v_redeem);
END;
$$;

-- O7 --------------------------------------------------------------------------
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

  -- Coupon (optional): checked against the coupon's own rules, never counted as used here.
  -- Usage is recorded only when the quotation is converted into an invoice.
  IF v_ccode IS NOT NULL THEN
    IF v_id IS NOT NULL THEN
      SELECT upper(coupon_code), coupon_percentage INTO v_old_code, v_old_pct FROM public.quotations WHERE id = v_id;
    END IF;
    SELECT * INTO v_coupon FROM public.coupons WHERE upper(code) = v_ccode;
    IF v_old_code IS NOT DISTINCT FROM v_ccode AND v_old_pct > 0 THEN
      -- Same coupon as when it was saved: keep its rate; expiry and usage are checked again at conversion.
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
    v_disc := LEAST(v_sub, v_disc + v_cdisc);
  END IF;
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
      subtotal, discount_amount, taxable_amount, gst_amount, grand_total, notes, created_by, updated_by,
      coupon_code, coupon_percentage, coupon_discount
    ) VALUES (
      trim(COALESCE(p_quotation->>'customer_name', '')), v_phone,
      NULLIF(trim(COALESCE(p_quotation->>'address', '')), ''),
      NULLIF(upper(trim(COALESCE(p_quotation->>'customer_gstin', ''))), ''),
      v_date, v_valid, 'OPEN',
      v_is_gst, v_rate_gst, v_mode, v_dtype, v_dvalue,
      v_sub, v_disc, v_taxable, v_gst, v_grand,
      NULLIF(left(trim(COALESCE(p_quotation->>'notes', '')), 2000), ''),
      NULLIF(trim(COALESCE(p_actor, '')), ''), NULLIF(trim(COALESCE(p_actor, '')), ''),
      v_ccode, v_cpct, v_cdisc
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
      updated_by = NULLIF(trim(COALESCE(p_actor, '')), ''),
      coupon_code = v_ccode, coupon_percentage = v_cpct, coupon_discount = v_cdisc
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

-- O8 --------------------------------------------------------------------------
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
  v_redeem JSONB;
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

  -- Coupon on the invoice: checked again now and counted once, in this same transaction.
  -- If it is no longer valid the whole conversion is undone (no bill, no stock, no usage).
  v_redeem := public.rnr_redeem_coupon_for_order(p_order, v_order, v_q.id);

  UPDATE public.quotations SET
    status = 'CONVERTED',
    converted_order_id = v_order.id,
    converted_invoice_no = v_order.invoice_no,
    converted_at = NOW(),
    updated_by = NULLIF(trim(COALESCE(p_actor, '')), '')
  WHERE id = v_q.id
  RETURNING * INTO v_q;

  RETURN v_sale || jsonb_build_object('quotation', to_jsonb(v_q), 'already_converted', false, 'coupon', v_redeem);
END;
$$;

-- Permissions ------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.rnr_coupon_problem(public.coupons, NUMERIC, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rnr_redeem_coupon_for_order(JSONB, public.orders, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rnr_coupon_check(TEXT, NUMERIC, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rnr_record_sale_with_coupon(JSONB, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rnr_coupon_check(TEXT, NUMERIC, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_record_sale_with_coupon(JSONB, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_save_quotation(JSONB, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_convert_quotation(UUID, JSONB, JSONB, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Quick check after running:
--   SELECT column_name FROM information_schema.columns WHERE table_name = 'quotations' AND column_name LIKE 'coupon%';
--   SELECT public.rnr_coupon_check('CHRISTMAS', 1310, NULL);
