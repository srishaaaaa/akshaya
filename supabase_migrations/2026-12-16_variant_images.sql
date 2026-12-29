-- ============================================================================
-- AKSHAYA PRODUCTS - A PHOTO FOR EACH VARIANT
-- 2026-12-16   (run AFTER 2026-12-13_fixed_loose_pricing_tracking.sql)
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again. ADDITIVE ONLY: nothing is dropped or deleted and no
-- product, bill, stock or log row is changed.
--
-- BEFORE RUNNING ON A DATABASE WITH REAL DATA: take a backup first.
--
-- What it adds
--   M1. product_stock_items.image_url   photo of one package size (or of the loose item)
--   M2. product_price_tiers.image_url   photo of one fixed loose quantity (100 g, 500 g ...)
--       Both hold only the public link of the file; the picture itself lives in Storage.
--   M3. Storage bucket "product-images" (public read). The bucket itself refuses
--       files over 5 MB and anything that is not JPG / PNG / WEBP.
--   M4. rnr_save_stock_items: same name and arguments, now also saves image_url
--       (an older app that does not send image_url leaves the photos as they are).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- M1 + M2. Photo links on the variant rows (a link, never the picture data)
-- ----------------------------------------------------------------------------
ALTER TABLE public.product_stock_items ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.product_price_tiers ADD COLUMN IF NOT EXISTS image_url TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'psi_image_url_is_link') THEN
    ALTER TABLE public.product_stock_items
      ADD CONSTRAINT psi_image_url_is_link CHECK (image_url IS NULL OR (length(image_url) <= 2048 AND image_url ~* '^https?://'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ppt_image_url_is_link') THEN
    ALTER TABLE public.product_price_tiers
      ADD CONSTRAINT ppt_image_url_is_link CHECK (image_url IS NULL OR (length(image_url) <= 2048 AND image_url ~* '^https?://'));
  END IF;
END $$;


-- ----------------------------------------------------------------------------
-- M3. Storage bucket for product photos: 5 MB, JPG / PNG / WEBP only
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('product-images', 'product-images', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public             = true,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Same access model as the rest of the app (the POS uses the public anon key),
-- limited to this one bucket. Files get a new name on every upload, so no UPDATE.
DROP POLICY IF EXISTS "rnr product images read" ON storage.objects;
CREATE POLICY "rnr product images read" ON storage.objects
  FOR SELECT TO anon, authenticated USING (bucket_id = 'product-images');
DROP POLICY IF EXISTS "rnr product images upload" ON storage.objects;
CREATE POLICY "rnr product images upload" ON storage.objects
  FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = 'product-images');
DROP POLICY IF EXISTS "rnr product images delete" ON storage.objects;
CREATE POLICY "rnr product images delete" ON storage.objects
  FOR DELETE TO anon, authenticated USING (bucket_id = 'product-images');


-- ----------------------------------------------------------------------------
-- M4. Save selling options + fixed prices, now with a photo for each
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
        -- M: the option's own photo. Left as it is when the caller does not send image_url.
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
        cost_price, selling_price, show_in_billing, sort_order, pricing_mode, image_url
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
        v_mode,
        NULLIF(trim(COALESCE(v_el->>'image_url', '')), '')
      ) RETURNING * INTO v_item;
      IF v_open > 0 THEN
        PERFORM public.rnr_log_movement(v_item, 'OPENING', 0, v_open, NULL, 'Opening stock', p_actor, NULL);
      END IF;
    END IF;

    -- Fixed price list: upsert the given quantities, switch the rest off (old bills keep their link).
    IF v_type = 'LOOSE' THEN
      IF v_mode = 'FIXED' THEN
        FOR v_tier IN SELECT * FROM jsonb_array_elements(v_el->'price_tiers') LOOP
          INSERT INTO public.product_price_tiers (stock_item_id, qty_base, price, is_active, image_url)
          VALUES (v_item.id, round((v_tier->>'qty_base')::NUMERIC, 3), round((v_tier->>'price')::NUMERIC, 2), true,
                  NULLIF(trim(COALESCE(v_tier->>'image_url', '')), ''))
          ON CONFLICT (stock_item_id, qty_base)
          DO UPDATE SET price = EXCLUDED.price, is_active = true, updated_at = NOW(),
            -- M: each quantity keeps its own photo; untouched when the caller does not send image_url.
            image_url = CASE WHEN v_tier ? 'image_url' THEN EXCLUDED.image_url ELSE public.product_price_tiers.image_url END;
        END LOOP;
      END IF;
      UPDATE public.product_price_tiers SET is_active = false, updated_at = NOW()
      WHERE stock_item_id = v_item.id AND is_active AND NOT (qty_base = ANY (v_qtys));
    END IF;
  END LOOP;

  RETURN QUERY SELECT * FROM public.product_stock_items WHERE product_id = p_product_id AND is_active ORDER BY sort_order, created_at;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rnr_save_stock_items(UUID, JSONB, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Quick check:
--   SELECT id, sell_type, pack_size, unit, image_url FROM product_stock_items WHERE is_active ORDER BY product_id, sort_order;
--   SELECT stock_item_id, qty_base, price, image_url FROM product_price_tiers WHERE is_active ORDER BY stock_item_id, qty_base;
--   SELECT id, public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'product-images';
