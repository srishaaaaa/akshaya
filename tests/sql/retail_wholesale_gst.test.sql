-- Database tests for supabase_migrations/2026-12-20_retail_wholesale_gst_invoices.sql
-- (retail / wholesale prices, item GST, INV-YYYY-00001 numbering, quotations, advance settlement).
-- Run against a SCRATCH database that has supabase_NEW_PROJECT_SETUP.sql applied (never production):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/retail_wholesale_gst.test.sql
-- Everything runs inside one transaction that is rolled back at the end.

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.check(cond BOOLEAN, msg TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'TEST FAILED: %', msg; END IF;
  RAISE NOTICE 'ok - %', msg;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.fails(p_sql TEXT, p_like TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN others THEN
  IF SQLERRM NOT LIKE p_like THEN RAISE NOTICE 'unexpected error: %', SQLERRM; RETURN false; END IF;
  RETURN true;
END $$;

-- A bill as the app sends it (item GST, totals checked by the database).
CREATE OR REPLACE FUNCTION pg_temp.sale(p_ref TEXT, p_items JSONB, p_total NUMERIC, p_extra JSONB DEFAULT '{}'::jsonb)
RETURNS JSONB LANGUAGE sql AS $$
  SELECT rnr_record_sale(
    jsonb_build_object('invoice_no', 'AUTO', 'client_ref', p_ref, 'customer_name', 'Test', 'phone', '9876543210',
                       'status', 'COMPLETED', 'order_type', 'pos_sale', 'tax_version', '2',
                       'total', p_total, 'items', p_items) || p_extra,
    p_items, 'admin')
$$;

DO $$
DECLARE
  v_year   TEXT := to_char(timezone('Asia/Kolkata', now()), 'YYYY');
  v_prod   UUID;
  v_loose  UUID;
  v_pack   UUID;
  v_r100   UUID;
  v_w100   UUID;
  v_items  JSONB;
  r        JSONB;
  r2       JSONB;
  q        JSONB;
  v_qid    UUID;
  v_inv1   TEXT;
  v_inv2   TEXT;
  v_n      BIGINT;
  v_calc   JSONB;
BEGIN
  DELETE FROM invoice_counters;

  -- ── Product: HSN + GST, retail AND wholesale prices ──────────────────────────────
  INSERT INTO products (name, item_type, category, hsn_code, gst_rate, gst_mode)
  VALUES ('RW Test Pepper', 'product', 'Spices', '0904', 5, 'inclusive') RETURNING id INTO v_prod;
  PERFORM rnr_save_stock_items(v_prod, jsonb_build_array(
    jsonb_build_object('sell_type', 'LOOSE', 'unit', 'g', 'opening_qty', 1000000, 'selling_price', 0.2, 'cost_price', 0.1,
      'pricing_mode', 'FIXED',
      'price_tiers', jsonb_build_array(jsonb_build_object('qty_base', 100000, 'price', 20), jsonb_build_object('qty_base', 500000, 'price', 90)),
      'wholesale_tiers', jsonb_build_array(jsonb_build_object('qty_base', 100000, 'price', 16))),
    jsonb_build_object('sell_type', 'PACKAGED', 'unit', 'g', 'pack_size', 50, 'pack_type', 'packet', 'opening_qty', 10,
      'selling_price', 60, 'wholesale_price', 50, 'cost_price', 30)
  ), 'admin');
  SELECT id INTO v_loose FROM product_stock_items WHERE product_id = v_prod AND sell_type = 'LOOSE';
  SELECT id INTO v_pack FROM product_stock_items WHERE product_id = v_prod AND sell_type = 'PACKAGED';
  SELECT id INTO v_r100 FROM product_price_tiers WHERE stock_item_id = v_loose AND qty_base = 100000 AND price_type = 'RETAIL';
  SELECT id INTO v_w100 FROM product_price_tiers WHERE stock_item_id = v_loose AND qty_base = 100000 AND price_type = 'WHOLESALE';
  PERFORM pg_temp.check(v_r100 IS NOT NULL AND v_w100 IS NOT NULL AND v_r100 <> v_w100, 'retail and wholesale 100 g prices are separate rows');
  PERFORM pg_temp.check((SELECT price FROM product_price_tiers WHERE id = v_w100) = 16, 'wholesale 100 g price saved (₹16)');
  PERFORM pg_temp.check((SELECT wholesale_price FROM product_stock_items WHERE id = v_pack) = 50, 'wholesale packet price saved (₹50)');
  PERFORM pg_temp.check((SELECT count(*) FROM product_price_tiers WHERE stock_item_id = v_loose AND price_type = 'RETAIL' AND is_active) = 2, 'two retail sizes');

  -- Saving again with only retail rows leaves the wholesale rows alone (older app versions)
  PERFORM rnr_save_stock_items(v_prod, jsonb_build_array(
    jsonb_build_object('id', v_loose, 'sell_type', 'LOOSE', 'unit', 'g', 'selling_price', 0.2, 'cost_price', 0.1, 'pricing_mode', 'FIXED',
      'price_tiers', jsonb_build_array(jsonb_build_object('qty_base', 100000, 'price', 21), jsonb_build_object('qty_base', 500000, 'price', 90))),
    jsonb_build_object('id', v_pack, 'sell_type', 'PACKAGED', 'unit', 'g', 'pack_size', 50, 'pack_type', 'packet', 'selling_price', 60, 'wholesale_price', 50, 'cost_price', 30)
  ), 'admin');
  PERFORM pg_temp.check((SELECT is_active FROM product_price_tiers WHERE id = v_w100), 'retail-only save keeps the wholesale rows');
  PERFORM pg_temp.check((SELECT price FROM product_price_tiers WHERE id = v_r100) = 21, 'retail 100 g price edited (₹21) without touching wholesale');

  -- ── Item GST maths (same as lib/gst.ts) ───────────────────────────────────────
  v_calc := rnr_bill_calc(jsonb_build_array(
    jsonb_build_object('base_price', 100, 'quantity', 2, 'gst_rate', 18, 'tax_mode', 'exclusive'),
    jsonb_build_object('base_price', 105, 'quantity', 1, 'gst_rate', 5, 'tax_mode', 'inclusive'),
    jsonb_build_object('base_price', 50, 'quantity', 1, 'gst_rate', 0, 'tax_mode', 'inclusive')), 0, 40);
  PERFORM pg_temp.check((v_calc->>'subtotal')::NUMERIC = 355, 'subtotal 355');
  PERFORM pg_temp.check((v_calc->>'gst')::NUMERIC = 41, 'GST 36 (18% added on 200) + 5 (5% inside 105) = 41');
  PERFORM pg_temp.check((v_calc->>'grand_total')::NUMERIC = 431, 'grand total = 200+36 + 105 + 50 + 40 delivery = 431 (no double GST)');

  -- ── Invoice numbers ───────────────────────────────────────────────────────────
  PERFORM pg_temp.check(rnr_peek_invoice_no() = 'INV-' || v_year || '-00001', 'preview shows INV-<year>-00001');
  PERFORM pg_temp.check(rnr_peek_invoice_no() = 'INV-' || v_year || '-00001', 'preview does not use the number');

  v_items := jsonb_build_array(
    jsonb_build_object('stock_item_id', v_pack, 'sell_type', 'PACKAGED', 'name', 'RW Pepper 50 g', 'quantity', 2, 'unit', 'packet',
      'base_price', 50, 'line_total', 100, 'gst_rate', 5, 'tax_mode', 'inclusive', 'hsn_code', '0904', 'price_type', 'WHOLESALE'),
    jsonb_build_object('stock_item_id', v_loose, 'price_tier_id', v_w100, 'sell_type', 'LOOSE', 'name', 'RW Pepper 100 g', 'quantity', 1, 'unit', 'g',
      'base_price', 16, 'line_total', 16, 'gst_rate', 5, 'tax_mode', 'inclusive', 'price_type', 'WHOLESALE'));
  r := pg_temp.sale('POS:t1', v_items, 116, jsonb_build_object('sale_type', 'WHOLESALE', 'customer_gstin', '33ABCDE1234F1Z5'));
  v_inv1 := r->'order'->>'invoice_no';
  PERFORM pg_temp.check(v_inv1 = 'INV-' || v_year || '-00001', 'first invoice is INV-<year>-00001');
  PERFORM pg_temp.check((r->'order'->>'sale_type') = 'WHOLESALE' AND (r->'order'->>'customer_gstin') = '33ABCDE1234F1Z5', 'sale type + GSTIN saved on the bill');
  PERFORM pg_temp.check((SELECT count(*) FROM order_items WHERE order_id = (r->'order'->>'id')::UUID AND gst_rate = 5 AND tax_mode = 'inclusive' AND price_type = 'WHOLESALE') = 2, 'each line keeps its GST and price list');
  PERFORM pg_temp.check((SELECT sum(gst_amount) FROM order_items WHERE order_id = (r->'order'->>'id')::UUID) = (r->'order'->>'gst_amount')::NUMERIC, 'line GST adds up to the bill GST');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 8, 'stock: 10 - 2 packets = 8 (one shared pool)');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 900000, 'loose pool: 1 kg - 100 g (wholesale size uses the same pool)');

  -- Retry of the same bill: same invoice, no second number, no stock taken again
  r2 := pg_temp.sale('POS:t1', v_items, 116, jsonb_build_object('sale_type', 'WHOLESALE'));
  PERFORM pg_temp.check((r2->>'duplicate')::BOOLEAN AND r2->'order'->>'invoice_no' = v_inv1, 'retry returns the same invoice');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 8, 'retry takes no stock');

  -- Wrong total from the browser: refused, number not used
  PERFORM pg_temp.check(pg_temp.fails($q$SELECT pg_temp.sale('POS:bad', '[{"name":"X","quantity":1,"base_price":100,"line_total":100,"gst_rate":18,"tax_mode":"exclusive"}]'::jsonb, 100)$q$, 'INVALID_TOTALS%'), 'a total that ignores exclusive GST is refused');
  PERFORM pg_temp.check(pg_temp.fails($q$SELECT pg_temp.sale('POS:bad2', '[{"name":"X","quantity":1,"base_price":100,"line_total":100,"gst_rate":120,"tax_mode":"exclusive"}]'::jsonb, 220)$q$, 'INVALID_SALE%GST rate%'), 'GST above 100% refused');
  PERFORM pg_temp.check(pg_temp.fails($q$SELECT pg_temp.sale('POS:bad3', '[{"name":"X","quantity":1,"base_price":100,"line_total":100,"gst_rate":0,"tax_mode":"inclusive"}]'::jsonb, 100, '{"customer_gstin":"33ABC"}'::jsonb)$q$, 'INVALID_SALE%GSTIN%'), 'bad GSTIN refused');
  PERFORM pg_temp.check(pg_temp.fails(format($q$SELECT pg_temp.sale('POS:bad5', '[{"name":"X","quantity":99,"base_price":1,"line_total":99,"gst_rate":0,"tax_mode":"inclusive","stock_item_id":"%s","sell_type":"PACKAGED","unit":"packet"}]'::jsonb, 99)$q$, v_pack), 'INSUFFICIENT_STOCK%'), 'not enough stock: refused');
  PERFORM pg_temp.check(pg_temp.fails($q$SELECT rnr_record_sale('{"invoice_no":"AUTO","customer_name":"x","total":0}'::jsonb, '[]'::jsonb, 'admin')$q$, 'INVALID_SALE%reference%'), 'AUTO numbering needs a retry reference');

  -- Next good bill gets 00002 (failed bills gave their numbers back)
  r := pg_temp.sale('POS:t2', '[{"name":"Gift wrap","quantity":1,"base_price":10,"line_total":10,"gst_rate":18,"tax_mode":"exclusive"}]'::jsonb, 11.8);
  v_inv2 := r->'order'->>'invoice_no';
  PERFORM pg_temp.check(v_inv2 = 'INV-' || v_year || '-00002', 'next invoice is 00002 (refused bills used no number)');
  PERFORM pg_temp.check((r->'order'->>'sale_type') = 'RETAIL', 'sale type defaults to RETAIL');

  -- A number already used by an older bill is skipped, never duplicated
  INSERT INTO orders (invoice_no, customer_name, status, total) VALUES ('INV-' || v_year || '-00003', 'Old', 'COMPLETED', 1);
  r := pg_temp.sale('POS:t3', '[{"name":"Gift wrap","quantity":1,"base_price":10,"line_total":10,"gst_rate":0,"tax_mode":"inclusive"}]'::jsonb, 10);
  PERFORM pg_temp.check(r->'order'->>'invoice_no' = 'INV-' || v_year || '-00004', 'an existing INV number is skipped (00003 -> 00004)');
  SELECT count(*) INTO v_n FROM orders WHERE invoice_no LIKE 'INV-' || v_year || '-%' GROUP BY invoice_no HAVING count(*) > 1;
  PERFORM pg_temp.check(v_n IS NULL, 'no duplicate invoice numbers');

  -- ── Quotations: own QT numbers, no INV number, no stock ───────────────────────
  q := rnr_save_quotation(
    jsonb_build_object('customer_name', 'Quote Co', 'phone', '9876543210', 'quotation_date', current_date, 'valid_until', current_date + 30,
      'sale_type', 'WHOLESALE', 'delivery_charge', 25, 'discount_type', 'FIXED', 'discount_value', 0, 'customer_gstin', '33ABCDE1234F1Z5'),
    jsonb_build_array(jsonb_build_object('stock_item_id', v_pack, 'sell_type', 'PACKAGED', 'name', 'RW Pepper 50 g', 'quantity', 2, 'unit', 'packet',
      'rate', 50, 'gst_rate', 5, 'tax_mode', 'inclusive', 'price_type', 'WHOLESALE')),
    'admin');
  v_qid := (q->'quotation'->>'id')::UUID;
  PERFORM pg_temp.check((q->'quotation'->>'quotation_no') ~ '^QT-[0-9]{4}-[0-9]{5,}$', 'quotation number is QT-<year>-00001 style');
  PERFORM pg_temp.check((q->'quotation'->>'grand_total')::NUMERIC = 125, 'quotation total = 100 (GST inside) + 25 delivery');
  PERFORM pg_temp.check((q->'quotation'->>'sale_type') = 'WHOLESALE' AND (q->'quotation'->>'delivery_charge')::NUMERIC = 25, 'quotation keeps sale type + delivery');
  PERFORM pg_temp.check(rnr_peek_invoice_no() = 'INV-' || v_year || '-00005', 'a quotation uses no invoice number');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 8, 'a quotation takes no stock');

  -- Convert: next INV at conversion, keeps the QT reference, second convert makes nothing new
  r := rnr_convert_quotation(v_qid,
    jsonb_build_object('invoice_no', 'AUTO', 'client_ref', 'QT:' || v_qid, 'customer_name', 'Quote Co', 'status', 'COMPLETED', 'order_type', 'pos_sale',
      'tax_version', '2', 'sale_type', 'WHOLESALE', 'delivery_charge', 25, 'total', 125),
    jsonb_build_array(jsonb_build_object('stock_item_id', v_pack, 'sell_type', 'PACKAGED', 'name', 'RW Pepper 50 g', 'quantity', 2, 'unit', 'packet',
      'base_price', 50, 'line_total', 100, 'gst_rate', 5, 'tax_mode', 'inclusive', 'price_type', 'WHOLESALE')),
    'admin');
  PERFORM pg_temp.check(r->'order'->>'invoice_no' = 'INV-' || v_year || '-00005', 'converted invoice gets the next number (00005)');
  PERFORM pg_temp.check((r->'order'->'split_details'->>'quotation_no') = q->'quotation'->>'quotation_no', 'invoice keeps the QT reference');
  PERFORM pg_temp.check((SELECT converted_invoice_no FROM quotations WHERE id = v_qid) = 'INV-' || v_year || '-00005', 'quotation points to its invoice');
  r2 := rnr_convert_quotation(v_qid,
    jsonb_build_object('invoice_no', 'AUTO', 'client_ref', 'QT:' || v_qid || ':again', 'customer_name', 'Quote Co', 'status', 'COMPLETED', 'tax_version', '2', 'total', 125),
    '[]'::jsonb, 'admin');
  PERFORM pg_temp.check((r2->>'already_converted')::BOOLEAN AND r2->'order'->>'invoice_no' = 'INV-' || v_year || '-00005', 'second conversion returns the same invoice');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 6, 'conversion took stock once (8 - 2)');

  -- ── Advance settlement: final INV on settlement, repeated settlement makes no second number ──
  r := pg_temp.sale('ADV:DEP-' || v_year || '-11111', '[{"name":"Advance item","quantity":1,"base_price":100,"line_total":100,"gst_rate":12,"tax_mode":"inclusive"}]'::jsonb, 100,
    jsonb_build_object('reference_number', 'DEP-' || v_year || '-11111'));
  PERFORM pg_temp.check(r->'order'->>'invoice_no' = 'INV-' || v_year || '-00006', 'advance settled as INV-...-00006');
  PERFORM pg_temp.check(r->'order'->>'reference_number' = 'DEP-' || v_year || '-11111', 'final invoice keeps the advance (DEP) reference');
  r2 := pg_temp.sale('ADV:DEP-' || v_year || '-11111', '[{"name":"Advance item","quantity":1,"base_price":100,"line_total":100,"gst_rate":12,"tax_mode":"inclusive"}]'::jsonb, 100);
  PERFORM pg_temp.check((r2->>'duplicate')::BOOLEAN AND r2->'order'->>'invoice_no' = 'INV-' || v_year || '-00006', 'settling again returns the same invoice');
  PERFORM pg_temp.check(rnr_peek_invoice_no() = 'INV-' || v_year || '-00007', 'no number was skipped or used twice');

  -- ── Year change: a new year starts again at 00001 ────────────────────────────
  INSERT INTO invoice_counters (year, last_no) VALUES (2099, 41);
  PERFORM pg_temp.check((SELECT last_no FROM invoice_counters WHERE year = v_year::INT) = 6, 'this year''s counter is 6');
  PERFORM pg_temp.check((SELECT count(*) FROM invoice_counters) = 2, 'one counter per year');

  -- ── Sales passcode column exists ───────────────────────────────────────────────
  PERFORM pg_temp.check(EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'store_settings' AND column_name = 'sales_passcode_hash'), 'store_settings.sales_passcode_hash exists');
END $$;

ROLLBACK;
