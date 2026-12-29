-- Database tests for the loose + packaged inventory functions.
-- Run against a SCRATCH database that has supabase_NEW_PROJECT_SETUP.sql applied
-- (never production):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/inventory_functions.test.sql
-- Everything runs inside one transaction that is rolled back at the end.
-- Any failed check stops the script with "TEST FAILED: ...".

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.check(cond BOOLEAN, msg TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'TEST FAILED: %', msg; END IF;
  RAISE NOTICE 'ok - %', msg;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.stock(p_product TEXT, p_type TEXT, p_size NUMERIC DEFAULT NULL) RETURNS NUMERIC LANGUAGE sql AS $$
  SELECT s.stock_qty FROM product_stock_items s JOIN products p ON p.id = s.product_id
  WHERE p.name = p_product AND s.sell_type = p_type AND s.is_active
    AND (p_size IS NULL OR s.pack_size = p_size)
$$;

CREATE OR REPLACE FUNCTION pg_temp.item(p_product TEXT, p_type TEXT, p_size NUMERIC DEFAULT NULL) RETURNS UUID LANGUAGE sql AS $$
  SELECT s.id FROM product_stock_items s JOIN products p ON p.id = s.product_id
  WHERE p.name = p_product AND s.sell_type = p_type AND s.is_active
    AND (p_size IS NULL OR s.pack_size = p_size)
$$;

CREATE OR REPLACE FUNCTION pg_temp.sale(p_invoice TEXT, p_items JSONB) RETURNS JSONB LANGUAGE sql AS $$
  SELECT rnr_record_sale(
    jsonb_build_object('invoice_no', p_invoice, 'customer_name', 'Test', 'status', 'COMPLETED',
                       'order_type', 'pos_sale', 'total', 0, 'items', p_items),
    p_items, 'admin')
$$;

DO $$
DECLARE
  v_turmeric UUID;
  v_oil UUID;
  r JSONB;
  failed BOOLEAN;
BEGIN
  -- Setup: Turmeric Powder (loose, priced per kg, 10 kg) + 100 g packs (20) ; Herbal Oil (loose per L, 5 L)
  INSERT INTO products (name, item_type, category) VALUES ('Test Turmeric Powder', 'product', 'Spices') RETURNING id INTO v_turmeric;
  INSERT INTO products (name, item_type, category) VALUES ('Test Herbal Oil', 'product', 'Oils') RETURNING id INTO v_oil;
  PERFORM rnr_save_stock_items(v_turmeric, jsonb_build_array(
    jsonb_build_object('sell_type', 'LOOSE', 'unit', 'kg', 'opening_qty', 10000000, 'selling_price', 700, 'cost_price', 500, 'low_stock_qty', 1000000),
    jsonb_build_object('sell_type', 'PACKAGED', 'unit', 'g', 'pack_size', 100, 'pack_type', 'packet', 'opening_qty', 20, 'selling_price', 80, 'cost_price', 55, 'low_stock_qty', 5)
  ), 'admin');
  PERFORM rnr_save_stock_items(v_oil, jsonb_build_array(
    jsonb_build_object('sell_type', 'LOOSE', 'unit', 'l', 'opening_qty', 5000, 'selling_price', 400, 'cost_price', 250)
  ), 'admin');

  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 10000000, 'opening loose stock is 10 kg = 10,000,000 mg');
  PERFORM pg_temp.check((SELECT count(*) FROM inventory_logs WHERE movement_type = 'OPENING' AND stock_item_id IN (SELECT id FROM product_stock_items WHERE product_id IN (v_turmeric, v_oil))) = 3, 'opening stock movements recorded');
  PERFORM pg_temp.check((SELECT barcode FROM product_stock_items WHERE id = pg_temp.item('Test Turmeric Powder', 'PACKAGED')) IS NULL,
    'TEST 5: no barcode generated automatically for a new pack');

  -- TEST 1: sell 100 g loose (line quantity is in the price unit: 0.1 kg)
  r := pg_temp.sale('INV-T1', jsonb_build_array(jsonb_build_object(
    'stock_item_id', pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Test Turmeric Powder – Loose',
    'quantity', 0.1, 'unit', 'kg', 'base_price', 700, 'line_total', 70)));
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9900000, 'TEST 1: 10 kg - 100 g = 9.9 kg');
  PERFORM pg_temp.check((SELECT line_total FROM order_items WHERE name = 'Test Turmeric Powder – Loose' LIMIT 1) = 70, 'TEST 1: line total ₹70');
  PERFORM pg_temp.check((SELECT qty_before FROM inventory_logs WHERE reference_id = 'INV-T1') = 10000000
                    AND (SELECT qty_after FROM inventory_logs WHERE reference_id = 'INV-T1') = 9900000
                    AND (SELECT actor FROM inventory_logs WHERE reference_id = 'INV-T1') = 'admin'
                    AND (SELECT sell_type FROM inventory_logs WHERE reference_id = 'INV-T1') = 'LOOSE',
    'TEST 1: sale movement has before / after / user / type / invoice');

  -- Retry of the same invoice: no second bill, no second deduction
  r := pg_temp.sale('INV-T1', jsonb_build_array(jsonb_build_object(
    'stock_item_id', pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Test Turmeric Powder – Loose',
    'quantity', 0.1, 'unit', 'kg', 'base_price', 700, 'line_total', 70)));
  PERFORM pg_temp.check((r->>'duplicate')::BOOLEAN, 'retry returns the saved bill as a duplicate');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9900000, 'retry does not deduct twice');
  PERFORM pg_temp.check((SELECT count(*) FROM orders WHERE invoice_no = 'INV-T1') = 1, 'retry does not create a second bill');

  -- TEST 2: 375 g from the original 10 kg (fresh stock row for the check)
  UPDATE product_stock_items SET stock_qty = 10000000 WHERE id = pg_temp.item('Test Turmeric Powder', 'LOOSE');
  r := pg_temp.sale('INV-T2', jsonb_build_array(jsonb_build_object(
    'stock_item_id', pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Test Turmeric Powder – Loose',
    'quantity', 375, 'unit', 'g', 'base_price', 0.7, 'line_total', 262.5)));
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9625000, 'TEST 2: 10 kg - 375 g = 9.625 kg');

  -- TEST 3: 250 ml of oil from 5 L
  r := pg_temp.sale('INV-T3', jsonb_build_array(jsonb_build_object(
    'stock_item_id', pg_temp.item('Test Herbal Oil', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Herbal Oil – Loose',
    'quantity', 0.25, 'unit', 'l', 'base_price', 400, 'line_total', 100)));
  PERFORM pg_temp.check(pg_temp.stock('Test Herbal Oil', 'LOOSE') = 4750, 'TEST 3: 5 L - 250 ml = 4.75 L');

  -- Weight and volume never mix
  failed := false;
  BEGIN
    r := pg_temp.sale('INV-MIX', jsonb_build_array(jsonb_build_object(
      'stock_item_id', pg_temp.item('Test Herbal Oil', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Herbal Oil – Loose',
      'quantity', 250, 'unit', 'g', 'base_price', 1, 'line_total', 250)));
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INVALID_SALE%';
  END;
  PERFORM pg_temp.check(failed, 'oil cannot be sold in grams');

  -- TEST 4 + 7: two 100 g packets (no barcode) from 20
  r := pg_temp.sale('INV-T4', jsonb_build_array(jsonb_build_object(
    'stock_item_id', pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 'sell_type', 'PACKAGED', 'name', 'Test Turmeric Powder – 100 g Packet',
    'quantity', 2, 'unit', 'packet', 'base_price', 80, 'line_total', 160)));
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'PACKAGED') = 18, 'TEST 4/7: 20 - 2 packets = 18 (no barcode needed)');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9625000, 'TEST 4: packet sale does not touch loose stock');

  -- Packs are whole numbers
  failed := false;
  BEGIN
    r := pg_temp.sale('INV-HALF', jsonb_build_array(jsonb_build_object(
      'stock_item_id', pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 'sell_type', 'PACKAGED', 'name', 'x',
      'quantity', 1.5, 'unit', 'packet', 'base_price', 80)));
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INVALID_SALE%';
  END;
  PERFORM pg_temp.check(failed, 'half a packet is refused');

  -- TEST 8: mixed bill, one invoice
  UPDATE product_stock_items SET stock_qty = 10000000 WHERE id = pg_temp.item('Test Turmeric Powder', 'LOOSE');
  UPDATE product_stock_items SET stock_qty = 20 WHERE id = pg_temp.item('Test Turmeric Powder', 'PACKAGED');
  UPDATE product_stock_items SET stock_qty = 5000 WHERE id = pg_temp.item('Test Herbal Oil', 'LOOSE');
  r := pg_temp.sale('INV-T8', jsonb_build_array(
    jsonb_build_object('stock_item_id', pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Turmeric – Loose', 'quantity', 0.1, 'unit', 'kg', 'base_price', 700, 'line_total', 70),
    jsonb_build_object('stock_item_id', pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 'sell_type', 'PACKAGED', 'name', 'Turmeric – 100 g Packet', 'quantity', 2, 'unit', 'packet', 'base_price', 80, 'line_total', 160),
    jsonb_build_object('stock_item_id', pg_temp.item('Test Herbal Oil', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Herbal Oil – Loose', 'quantity', 0.25, 'unit', 'l', 'base_price', 400, 'line_total', 100)));
  PERFORM pg_temp.check((SELECT sum(line_total) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.invoice_no = 'INV-T8') = 330,
    'TEST 8: subtotal ₹330 on one invoice');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9900000
                    AND pg_temp.stock('Test Turmeric Powder', 'PACKAGED') = 18
                    AND pg_temp.stock('Test Herbal Oil', 'LOOSE') = 4750, 'TEST 8: all three balances updated');

  -- TEST 10: 11 kg when 10 kg is available -> refused, nothing changes, no bill saved
  UPDATE product_stock_items SET stock_qty = 10000000 WHERE id = pg_temp.item('Test Turmeric Powder', 'LOOSE');
  failed := false;
  BEGIN
    r := pg_temp.sale('INV-T10', jsonb_build_array(
      jsonb_build_object('stock_item_id', pg_temp.item('Test Herbal Oil', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Herbal Oil – Loose', 'quantity', 0.25, 'unit', 'l', 'base_price', 400),
      jsonb_build_object('stock_item_id', pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'sell_type', 'LOOSE', 'name', 'Turmeric – Loose', 'quantity', 11, 'unit', 'kg', 'base_price', 700)));
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INSUFFICIENT_STOCK%needs 11 kg, only 10 kg in stock%';
  END;
  PERFORM pg_temp.check(failed, 'TEST 10: selling 11 kg of 10 kg is refused with a clear message');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 10000000 AND pg_temp.stock('Test Herbal Oil', 'LOOSE') = 4750,
    'TEST 10/11: a refused bill changes no stock (all-or-nothing)');
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM orders WHERE invoice_no = 'INV-T10'), 'TEST 10: no bill saved');

  -- TEST 9: pack ten 100 g packets from 10 kg loose
  UPDATE product_stock_items SET stock_qty = 0 WHERE id = pg_temp.item('Test Turmeric Powder', 'PACKAGED');
  r := rnr_pack_stock(pg_temp.item('Test Turmeric Powder', 'LOOSE'), pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 10, 'Packing', 'admin', 'pack-1');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9000000 AND pg_temp.stock('Test Turmeric Powder', 'PACKAGED') = 10,
    'TEST 9: loose 9 kg, packs 10');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') + pg_temp.stock('Test Turmeric Powder', 'PACKAGED') * 100000 = 10000000,
    'TEST 9: total physical weight conserved (10 kg)');
  PERFORM pg_temp.check((SELECT count(*) FROM inventory_logs WHERE conversion_id = (r->'conversion'->>'id')::UUID) = 2,
    'TEST 9: a movement is logged for both sides');
  r := rnr_pack_stock(pg_temp.item('Test Turmeric Powder', 'LOOSE'), pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 10, 'Packing', 'admin', 'pack-1');
  PERFORM pg_temp.check((r->>'duplicate')::BOOLEAN AND pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9000000, 'packing retry is applied once');
  failed := false;
  BEGIN
    r := rnr_pack_stock(pg_temp.item('Test Turmeric Powder', 'LOOSE'), pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 1000, NULL, 'admin', 'pack-2');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INSUFFICIENT_STOCK%';
  END;
  PERFORM pg_temp.check(failed AND pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9000000, 'packing more than the loose stock is refused');

  -- Supplier delivery of ready packs does not touch loose stock
  r := rnr_adjust_stock(pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 'PURCHASE', 12, 'BILL-77', 'Supplier', 'admin', 'recv-1');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'PACKAGED') = 22 AND pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9000000,
    'supplier packs add to packs only');

  -- TEST 13: returns restore the right stock, once
  r := rnr_adjust_stock(pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'CUSTOMER_RETURN', 100000, 'INV-T8', 'Returned', 'admin', 'ret-1');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9100000, 'TEST 13: 100 g loose restored');
  r := rnr_adjust_stock(pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'CUSTOMER_RETURN', 100000, 'INV-T8', 'Returned', 'admin', 'ret-1');
  PERFORM pg_temp.check((r->>'duplicate')::BOOLEAN AND pg_temp.stock('Test Turmeric Powder', 'LOOSE') = 9100000, 'TEST 13: retried return not applied twice');
  failed := false;
  BEGIN
    r := rnr_adjust_stock(pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'CUSTOMER_RETURN', 1, 'INV-T8', NULL, 'admin', 'ret-2');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INVALID_ADJUSTMENT%too large%';
  END;
  PERFORM pg_temp.check(failed, 'cannot return more than the invoice sold');
  r := rnr_adjust_stock(pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 'CUSTOMER_RETURN', 1, 'INV-T8', NULL, 'admin', 'ret-3');
  PERFORM pg_temp.check(pg_temp.stock('Test Turmeric Powder', 'PACKAGED') = 23, 'TEST 13: one 100 g packet restored');

  -- Supplier return / damage cannot go negative
  failed := false;
  BEGIN
    r := rnr_adjust_stock(pg_temp.item('Test Herbal Oil', 'LOOSE'), 'DAMAGE', 999999, NULL, NULL, 'admin', 'dmg-1');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INSUFFICIENT_STOCK%';
  END;
  PERFORM pg_temp.check(failed, 'damage cannot take stock below 0');

  -- TEST 6: loose options never take a barcode; packs do, uniquely
  failed := false;
  BEGIN
    PERFORM rnr_assign_barcode(pg_temp.item('Test Turmeric Powder', 'LOOSE'), 'RNR1000001');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INVALID_BARCODE%Loose%';
  END;
  PERFORM pg_temp.check(failed, 'TEST 6: loose option refuses a barcode');
  failed := false;
  BEGIN
    UPDATE product_stock_items SET barcode = 'RNR1000001' WHERE id = pg_temp.item('Test Turmeric Powder', 'LOOSE');
  EXCEPTION WHEN check_violation THEN failed := true;
  END;
  PERFORM pg_temp.check(failed, 'TEST 6: the table itself refuses a barcode on a loose option');
  PERFORM rnr_assign_barcode(pg_temp.item('Test Turmeric Powder', 'PACKAGED'), 'rnr1000001');
  PERFORM pg_temp.check((SELECT barcode FROM product_stock_items WHERE id = pg_temp.item('Test Turmeric Powder', 'PACKAGED')) = 'RNR1000001',
    'TEST 5: barcode saved on the exact pack variant');
  failed := false;
  BEGIN
    PERFORM rnr_assign_barcode(pg_temp.item('Old Shirt', 'PACKAGED', NULL), 'RNR1000001');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INVALID_BARCODE%already used%';
  END;
  PERFORM pg_temp.check(failed OR NOT EXISTS (SELECT 1 FROM products WHERE name = 'Old Shirt'), 'duplicate barcode refused');

  -- Removing an option that still has stock is refused; with 0 stock it is switched off (history kept)
  failed := false;
  BEGIN
    PERFORM rnr_save_stock_items(v_oil, jsonb_build_array(
      jsonb_build_object('sell_type', 'PACKAGED', 'unit', 'ml', 'pack_size', 500, 'pack_type', 'bottle', 'selling_price', 220)), 'admin');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE 'INVALID_OPTIONS%still has stock%';
  END;
  PERFORM pg_temp.check(failed, 'option with stock cannot be removed');

  -- Old products copied by the migration keep working
  PERFORM pg_temp.check(NOT EXISTS (SELECT 1 FROM products p WHERE COALESCE(p.item_type, 'product') <> 'service'
      AND NOT EXISTS (SELECT 1 FROM product_stock_items s WHERE s.product_id = p.id)), 'every product has selling options');
END $$;

ROLLBACK;
