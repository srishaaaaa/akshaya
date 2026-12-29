-- Database tests for quotations (supabase_migrations/2026-12-18_quotations.sql).
-- Run against a SCRATCH database that has supabase_NEW_PROJECT_SETUP.sql applied (never production):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/quotations.test.sql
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

DO $$
DECLARE
  v_prod   UUID;
  v_loose  UUID;
  v_pack   UUID;
  v_t100   UUID;
  v_t500   UUID;
  r        JSONB;
  q1       JSONB;
  q2       JSONB;
  v_qid    UUID;
  v_no     TEXT;
  v_items  JSONB;
  v_order  JSONB;
  v_logs   BIGINT;
  v_orders BIGINT;
BEGIN
  -- Loose powder (1 kg shared pool, fixed sizes 100 g / 500 g) + 10 g packets (10)
  INSERT INTO products (name, item_type, category) VALUES ('QT Test Powder', 'product', 'Spices') RETURNING id INTO v_prod;
  PERFORM rnr_save_stock_items(v_prod, jsonb_build_array(
    jsonb_build_object('sell_type', 'LOOSE', 'unit', 'g', 'opening_qty', 1000000, 'selling_price', 0.2, 'cost_price', 0.1,
      'pricing_mode', 'FIXED', 'price_tiers', jsonb_build_array(
        jsonb_build_object('qty_base', 100000, 'price', 20), jsonb_build_object('qty_base', 500000, 'price', 90))),
    jsonb_build_object('sell_type', 'PACKAGED', 'unit', 'g', 'pack_size', 10, 'pack_type', 'packet', 'opening_qty', 10, 'selling_price', 200, 'cost_price', 100)
  ), 'admin');
  SELECT id INTO v_loose FROM product_stock_items WHERE product_id = v_prod AND sell_type = 'LOOSE';
  SELECT id INTO v_pack FROM product_stock_items WHERE product_id = v_prod AND sell_type = 'PACKAGED';
  SELECT id INTO v_t100 FROM product_price_tiers WHERE stock_item_id = v_loose AND qty_base = 100000;
  SELECT id INTO v_t500 FROM product_price_tiers WHERE stock_item_id = v_loose AND qty_base = 500000;
  SELECT count(*) INTO v_logs FROM inventory_logs;
  SELECT count(*) INTO v_orders FROM orders;

  v_items := jsonb_build_array(
    jsonb_build_object('stock_item_id', v_loose, 'price_tier_id', v_t100, 'sell_type', 'LOOSE', 'name', 'QT Test Powder – Loose – 100 g',
      'quantity', 3, 'unit', 'g', 'rate', 20, 'image_url', 'https://example.com/100g.jpg'),
    jsonb_build_object('stock_item_id', v_pack, 'sell_type', 'PACKAGED', 'name', 'QT Test Powder – 10 g Packet', 'quantity', 2, 'unit', 'packet', 'rate', 200),
    jsonb_build_object('name', 'Gift wrap', 'quantity', 1, 'rate', 50.5)
  );

  -- TEST 10: create -> QT number, totals worked out by the database
  q1 := rnr_save_quotation(jsonb_build_object('customer_name', 'Priya', 'phone', '98765 43210', 'quotation_date', CURRENT_DATE,
          'valid_until', CURRENT_DATE + 30, 'is_gst', true, 'gst_percentage', 5, 'tax_mode', 'exclusive',
          'discount_type', 'FIXED', 'discount_value', 10.5, 'subtotal', 1, 'grand_total', 1), v_items, 'staff');
  v_qid := (q1->'quotation'->>'id')::UUID;
  v_no := q1->'quotation'->>'quotation_no';
  PERFORM pg_temp.check(v_no ~ '^QT-[0-9]{4}-[0-9]{5,}$', 'TEST 10: quotation number looks like QT-2026-00001 (' || v_no || ')');
  PERFORM pg_temp.check((q1->'quotation'->>'subtotal')::NUMERIC = 510.5, 'subtotal 3x20 + 2x200 + 50.50 = 510.50 (browser value ignored)');
  PERFORM pg_temp.check((q1->'quotation'->>'discount_amount')::NUMERIC = 10.5, 'discount 10.50');
  PERFORM pg_temp.check((q1->'quotation'->>'gst_amount')::NUMERIC = 25, 'GST 5% of 500 = 25 (exclusive)');
  PERFORM pg_temp.check((q1->'quotation'->>'grand_total')::NUMERIC = 525, 'grand total 525');
  PERFORM pg_temp.check(q1->'quotation'->>'phone' = '9876543210', 'phone saved as 10 digits');
  PERFORM pg_temp.check(jsonb_array_length(q1->'items') = 3, 'three lines saved');
  PERFORM pg_temp.check((q1->'items'->0->>'image_url') = 'https://example.com/100g.jpg', 'variant photo kept on the line');
  PERFORM pg_temp.check((q1->'items'->0->>'price_tier_id')::UUID = v_t100 AND (q1->'items'->0->>'tier_qty_base')::NUMERIC = 100000, 'loose size link kept');

  q2 := rnr_save_quotation(jsonb_build_object('customer_name', 'Second', 'valid_until', CURRENT_DATE + 7), jsonb_build_array(
          jsonb_build_object('name', 'Item', 'quantity', 1, 'rate', 10)), 'admin');
  PERFORM pg_temp.check(split_part(q2->'quotation'->>'quotation_no', '-', 3)::BIGINT = split_part(v_no, '-', 3)::BIGINT + 1, 'next quotation gets the next number');
  PERFORM pg_temp.check(q2->'quotation'->>'quotation_no' <> v_no, 'numbers never repeat');

  -- TEST 14: creating quotations moved no stock and made no bill / movement / credit
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 1000000, 'TEST 14: loose stock untouched by create');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 10, 'TEST 14: packet stock untouched by create');
  PERFORM pg_temp.check((SELECT count(*) FROM inventory_logs) = v_logs, 'TEST 14: no stock movement logged');
  PERFORM pg_temp.check((SELECT count(*) FROM orders) = v_orders, 'TEST 14: no bill / credit created');

  -- Validation on the server
  PERFORM pg_temp.check(pg_temp.fails(format($f$SELECT rnr_save_quotation('{"valid_until":"%s","quotation_date":"%s"}', '[{"name":"x","quantity":1,"rate":1}]')$f$, CURRENT_DATE - 1, CURRENT_DATE), '%Valid Until cannot be before%'), 'valid-until before the date is refused');
  PERFORM pg_temp.check(pg_temp.fails($f$SELECT rnr_save_quotation('{}', '[]')$f$, '%at least one item%'), 'empty quotation refused');
  PERFORM pg_temp.check(pg_temp.fails($f$SELECT rnr_save_quotation('{}', '[{"name":"x","quantity":0,"rate":1}]')$f$, '%quantity greater than 0%'), 'zero quantity refused');
  PERFORM pg_temp.check(pg_temp.fails($f$SELECT rnr_save_quotation('{}', '[{"name":"x","quantity":1,"rate":-5}]')$f$, '%rate of 0 or more%'), 'negative rate refused');
  PERFORM pg_temp.check(pg_temp.fails($f$SELECT rnr_save_quotation('{"phone":"12345"}', '[{"name":"x","quantity":1,"rate":1}]')$f$, '%10 digits%'), 'short phone refused');
  -- 2026-12-20: GST is per item, any rate from 0 to 100% (custom rates allowed); above 100 is refused.
  PERFORM pg_temp.check(pg_temp.fails($f$SELECT rnr_save_quotation('{"is_gst":true,"gst_percentage":140}', '[{"name":"x","quantity":1,"rate":1}]')$f$, '%GST%'), 'GST over 100% refused');
  PERFORM pg_temp.check(pg_temp.fails($f$SELECT rnr_save_quotation('{"discount_type":"PERCENT","discount_value":150}', '[{"name":"x","quantity":1,"rate":1}]')$f$, '%discount%'), 'discount over 100% refused');
  PERFORM pg_temp.check(pg_temp.fails(format($f$SELECT rnr_save_quotation('{}', '[{"name":"x","stock_item_id":"%s","sell_type":"PACKAGED","quantity":1.5,"rate":1}]')$f$, v_pack), '%whole%'), 'half a packet refused');

  -- TEST 13: edit keeps the number, replaces lines, still no stock
  r := rnr_save_quotation(jsonb_build_object('id', v_qid, 'customer_name', 'Priya K', 'phone', '9876543210',
         'quotation_date', CURRENT_DATE, 'valid_until', CURRENT_DATE + 15, 'is_gst', true, 'gst_percentage', 5, 'tax_mode', 'inclusive'),
         jsonb_build_array(
           jsonb_build_object('stock_item_id', v_loose, 'price_tier_id', v_t500, 'name', 'QT Test Powder – Loose – 500 g', 'quantity', 1, 'unit', 'g', 'rate', 90),
           jsonb_build_object('stock_item_id', v_pack, 'name', 'QT Test Powder – 10 g Packet', 'quantity', 4, 'unit', 'packet', 'rate', 200)), 'admin');
  PERFORM pg_temp.check(r->'quotation'->>'quotation_no' = v_no, 'TEST 13: edit keeps the same QT number');
  PERFORM pg_temp.check((SELECT count(*) FROM quotations WHERE quotation_no = v_no) = 1, 'TEST 13: edit does not duplicate the quotation');
  PERFORM pg_temp.check(jsonb_array_length(r->'items') = 2 AND r->'quotation'->>'customer_name' = 'Priya K', 'TEST 13: lines and customer replaced');
  -- 2026-12-20: GST is worked out per line (4.29 + 38.10), so 42.39 rather than 42.38 on the whole bill.
  PERFORM pg_temp.check((r->'quotation'->>'grand_total')::NUMERIC = 890 AND (r->'quotation'->>'gst_amount')::NUMERIC = 42.39,
    'inclusive GST: 890 total, 42.39 GST inside (per line)');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 10, 'TEST 14: editing moved no stock');

  -- TEST 17: failed conversion (not enough packets) -> nothing saved, nothing deducted, still OPEN
  v_items := jsonb_build_array(
    jsonb_build_object('stock_item_id', v_loose, 'sell_type', 'LOOSE', 'price_tier_id', v_t500, 'tier_qty_base', 500000, 'name', 'QT Test Powder – Loose – 500 g', 'quantity', 1, 'unit', 'g', 'base_price', 90, 'line_total', 90),
    jsonb_build_object('stock_item_id', v_pack, 'sell_type', 'PACKAGED', 'name', 'QT Test Powder – 10 g Packet', 'quantity', 40, 'unit', 'packet', 'base_price', 200, 'line_total', 8000));
  v_order := jsonb_build_object('invoice_no', 'INV-QT-FAIL', 'customer_name', 'Priya K', 'status', 'COMPLETED', 'order_type', 'pos_sale', 'total', 8090, 'items', v_items);
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_convert_quotation(%L, %L, %L, %L)', v_qid, v_order, v_items, 'admin'), '%INSUFFICIENT_STOCK%'),
    'TEST 17: conversion with too little stock is refused');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 1000000, 'TEST 17: loose stock not partly deducted');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 10, 'TEST 17: packet stock not deducted');
  PERFORM pg_temp.check((SELECT status FROM quotations WHERE id = v_qid) = 'OPEN', 'TEST 17: quotation stays OPEN');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM orders WHERE invoice_no = 'INV-QT-FAIL'), 'TEST 17: no invoice left behind');

  -- TEST 15 + 16: successful conversion -> one invoice, stock taken once from the right pools
  v_items := jsonb_build_array(
    jsonb_build_object('stock_item_id', v_loose, 'sell_type', 'LOOSE', 'price_tier_id', v_t500, 'tier_qty_base', 500000, 'name', 'QT Test Powder – Loose – 500 g', 'quantity', 1, 'unit', 'g', 'base_price', 90, 'line_total', 90),
    jsonb_build_object('stock_item_id', v_pack, 'sell_type', 'PACKAGED', 'name', 'QT Test Powder – 10 g Packet', 'quantity', 4, 'unit', 'packet', 'base_price', 200, 'line_total', 800));
  v_order := jsonb_build_object('invoice_no', 'INV-QT-OK', 'customer_name', 'Priya K', 'status', 'COMPLETED', 'order_type', 'pos_sale',
    'total', 890, 'grand_total', 890, 'items', v_items, 'split_details', jsonb_build_object('cash', 890));
  r := rnr_convert_quotation(v_qid, v_order, v_items, 'admin');
  PERFORM pg_temp.check(NOT (r->>'already_converted')::BOOLEAN AND r->'order'->>'invoice_no' = 'INV-QT-OK', 'TEST 15: invoice INV-QT-OK created');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 500000, 'TEST 16: 500 g taken from the shared loose pool');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 6, 'TEST 16: 4 packets taken');
  PERFORM pg_temp.check((SELECT status || '|' || converted_invoice_no FROM quotations WHERE id = v_qid) = 'CONVERTED|INV-QT-OK', 'TEST 15: quotation marked CONVERTED with its invoice');
  PERFORM pg_temp.check((SELECT converted_order_id FROM quotations WHERE id = v_qid) = (SELECT id FROM orders WHERE invoice_no = 'INV-QT-OK'), 'quotation linked to the order row');
  PERFORM pg_temp.check((SELECT split_details->>'quotation_no' FROM orders WHERE invoice_no = 'INV-QT-OK') = v_no
                    AND (SELECT split_details->>'cash' FROM orders WHERE invoice_no = 'INV-QT-OK') = '890', 'invoice remembers its QT number and keeps its payment details');

  -- TEST 18: converting again (second click, other counter, retry with a new invoice number) never deducts again
  r := rnr_convert_quotation(v_qid, v_order || '{"invoice_no":"INV-QT-AGAIN"}', v_items, 'admin');
  PERFORM pg_temp.check((r->>'already_converted')::BOOLEAN AND r->'order'->>'invoice_no' = 'INV-QT-OK', 'TEST 18: second conversion returns the first invoice');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 6, 'TEST 18: no second deduction');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM orders WHERE invoice_no = 'INV-QT-AGAIN'), 'TEST 18: no second invoice');
  PERFORM pg_temp.check((SELECT count(*) FROM inventory_logs WHERE reference_id = 'INV-QT-OK') = 2, 'exactly one movement per stock pool');

  -- A converted quotation is locked for editing
  PERFORM pg_temp.check(pg_temp.fails(format($f$SELECT rnr_save_quotation('{"id":"%s"}', '[{"name":"x","quantity":1,"rate":1}]')$f$, v_qid), '%QUOTATION_LOCKED%'),
    'converted quotation cannot be edited');
END $$;

-- The app (anon) can read quotations but cannot write them directly.
SET LOCAL ROLE anon;
SELECT pg_temp.check((SELECT count(*) FROM quotations) >= 2, 'anon can read quotations');
DO $$
BEGIN
  BEGIN
    INSERT INTO quotations (customer_name, valid_until) VALUES ('sneaky', CURRENT_DATE);
    RAISE EXCEPTION 'TEST FAILED: anon could insert a quotation directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok - anon cannot insert quotations directly';
  END;
  BEGIN
    UPDATE quotations SET status = 'CONVERTED';
    RAISE EXCEPTION 'TEST FAILED: anon could update a quotation directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'ok - anon cannot change quotation status directly';
  END;
END $$;
RESET ROLE;

ROLLBACK;
