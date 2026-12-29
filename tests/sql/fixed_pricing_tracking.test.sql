-- Database tests for fixed loose prices, loose product tracking and bill cancel.
-- Run against a SCRATCH database with both inventory migrations applied (never production):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/fixed_pricing_tracking.test.sql
-- Runs in one transaction that is rolled back at the end.

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.check(cond BOOLEAN, msg TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'TEST FAILED: %', msg; END IF;
  RAISE NOTICE 'ok - %', msg;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.sale(p_invoice TEXT, p_items JSONB) RETURNS JSONB LANGUAGE sql AS $$
  SELECT rnr_record_sale(
    jsonb_build_object('invoice_no', p_invoice, 'customer_name', 'Test', 'status', 'COMPLETED',
                       'order_type', 'pos_sale', 'total', 0, 'items', p_items),
    p_items, 'admin')
$$;

DO $$
DECLARE
  v_rice   UUID;
  v_soap   UUID;
  v_loose  UUID;
  v_pack   UUID;
  v_t100   UUID;
  v_t200   UUID;
  r        JSONB;
  failed   BOOLEAN;
  t        RECORD;
BEGIN
  -- Rice: loose by kg, 100 kg opening, cost ₹50/kg, FIXED prices 100 g = ₹8, 200 g = ₹15
  INSERT INTO products (name, item_type) VALUES ('FT Rice', 'product') RETURNING id INTO v_rice;
  PERFORM rnr_save_stock_items(v_rice, jsonb_build_array(jsonb_build_object(
    'sell_type', 'LOOSE', 'unit', 'kg', 'opening_qty', 100000000, 'cost_price', 50, 'selling_price', 0,
    'pricing_mode', 'FIXED',
    'price_tiers', jsonb_build_array(jsonb_build_object('qty_base', 100000, 'price', 8),
                                     jsonb_build_object('qty_base', 200000, 'price', 15)))), 'admin');
  SELECT id INTO v_loose FROM product_stock_items WHERE product_id = v_rice;
  SELECT id INTO v_t100 FROM product_price_tiers WHERE stock_item_id = v_loose AND qty_base = 100000;
  SELECT id INTO v_t200 FROM product_price_tiers WHERE stock_item_id = v_loose AND qty_base = 200000;
  PERFORM pg_temp.check((SELECT pricing_mode FROM product_stock_items WHERE id = v_loose) = 'FIXED', 'fixed pricing saved');
  PERFORM pg_temp.check((SELECT count(*) FROM product_price_tiers WHERE stock_item_id = v_loose AND is_active) = 2, 'two fixed prices saved');

  -- Sell 200 g of rice at the fixed ₹15
  r := pg_temp.sale('FT-1', jsonb_build_array(jsonb_build_object(
    'stock_item_id', v_loose, 'sell_type', 'LOOSE', 'name', 'FT Rice – 200 g', 'quantity', 1, 'unit', 'kg',
    'price_tier_id', v_t200, 'base_price', 15, 'line_total', 15)));
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 99800000, 'stock 100 kg -> 99.8 kg');
  SELECT * INTO t FROM loose_sale_tracking WHERE invoice_no = 'FT-1';
  PERFORM pg_temp.check(t.qty_base = 200000, 'tracking: 200 g sold');
  PERFORM pg_temp.check(t.cost_amount = 10, 'tracking: cost ₹10 (200 g at ₹50/kg)');
  PERFORM pg_temp.check(t.revenue = 15 AND t.gross_profit = 5, 'tracking: revenue ₹15, profit ₹5');
  PERFORM pg_temp.check(t.stock_after = 99800000, 'tracking: remaining 99.8 kg');
  PERFORM pg_temp.check(t.price_tier_id = v_t200 AND t.pricing_mode = 'FIXED', 'tracking: fixed quantity linked');
  PERFORM pg_temp.check((SELECT tier_qty_base FROM order_items WHERE order_id = t.order_id) = 200000, 'bill line keeps the fixed quantity');

  -- Retry of the same bill: nothing new
  r := pg_temp.sale('FT-1', jsonb_build_array(jsonb_build_object(
    'stock_item_id', v_loose, 'sell_type', 'LOOSE', 'name', 'FT Rice – 200 g', 'quantity', 1, 'unit', 'kg',
    'price_tier_id', v_t200, 'base_price', 15, 'line_total', 15)));
  PERFORM pg_temp.check((r->>'duplicate')::BOOLEAN, 'retry reported as duplicate');
  PERFORM pg_temp.check((SELECT count(*) FROM loose_sale_tracking WHERE invoice_no = 'FT-1') = 1, 'exactly one tracking row per sale line');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 99800000, 'retry does not deduct again');

  -- Two lines of the same loose item in one bill: remaining stock steps down line by line
  r := pg_temp.sale('FT-2', jsonb_build_array(
    jsonb_build_object('stock_item_id', v_loose, 'sell_type', 'LOOSE', 'name', 'FT Rice – 100 g', 'quantity', 2, 'unit', 'kg',
                       'price_tier_id', v_t100, 'base_price', 8, 'line_total', 16),
    jsonb_build_object('stock_item_id', v_loose, 'sell_type', 'LOOSE', 'name', 'FT Rice – 200 g', 'quantity', 1, 'unit', 'kg',
                       'price_tier_id', v_t200, 'base_price', 15, 'line_total', 15)));
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 99400000, '2 x 100 g + 200 g -> 99.4 kg');
  PERFORM pg_temp.check((SELECT array_agg(stock_after ORDER BY stock_after DESC) FROM loose_sale_tracking WHERE invoice_no = 'FT-2')
                        = ARRAY[99600000, 99400000]::NUMERIC[], 'remaining stock recorded per line');

  -- A fixed-price item cannot be sold by free weight
  failed := false;
  BEGIN
    PERFORM pg_temp.sale('FT-3', jsonb_build_array(jsonb_build_object(
      'stock_item_id', v_loose, 'sell_type', 'LOOSE', 'name', 'FT Rice', 'quantity', 0.3, 'unit', 'kg', 'base_price', 50)));
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE '%fixed quantities%';
  END;
  PERFORM pg_temp.check(failed, 'free weight refused for a fixed-price item');

  -- Half a fixed quantity is refused
  failed := false;
  BEGIN
    PERFORM pg_temp.sale('FT-4', jsonb_build_array(jsonb_build_object(
      'stock_item_id', v_loose, 'sell_type', 'LOOSE', 'name', 'FT Rice', 'quantity', 1.5, 'unit', 'kg', 'price_tier_id', v_t100, 'base_price', 8)));
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE '%whole fixed quantities%';
  END;
  PERFORM pg_temp.check(failed, 'part of a fixed quantity refused');

  -- Editing: cost goes to ₹60/kg and 100 g is dropped. Old tracking keeps ₹10; 100 g is switched off, not deleted.
  PERFORM rnr_save_stock_items(v_rice, jsonb_build_array(jsonb_build_object(
    'id', v_loose, 'sell_type', 'LOOSE', 'unit', 'kg', 'cost_price', 60, 'selling_price', 0,
    'pricing_mode', 'FIXED', 'price_tiers', jsonb_build_array(jsonb_build_object('qty_base', 200000, 'price', 16)))), 'admin');
  PERFORM pg_temp.check((SELECT cost_amount FROM loose_sale_tracking WHERE invoice_no = 'FT-1') = 10, 'old tracking cost unchanged after cost edit');
  PERFORM pg_temp.check((SELECT is_active FROM product_price_tiers WHERE id = v_t100) = false, 'removed fixed quantity switched off (kept for old bills)');
  PERFORM pg_temp.check((SELECT price FROM product_price_tiers WHERE id = v_t200) = 16, 'fixed price updated in place');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 99400000, 'editing does not touch stock');
  failed := false;
  BEGIN
    PERFORM pg_temp.sale('FT-5', jsonb_build_array(jsonb_build_object(
      'stock_item_id', v_loose, 'sell_type', 'LOOSE', 'name', 'FT Rice', 'quantity', 1, 'unit', 'kg', 'price_tier_id', v_t100, 'base_price', 8)));
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE '%no longer offered%';
  END;
  PERFORM pg_temp.check(failed, 'switched-off fixed quantity cannot be billed');

  -- New sale uses the new cost
  r := pg_temp.sale('FT-6', jsonb_build_array(jsonb_build_object(
    'stock_item_id', v_loose, 'sell_type', 'LOOSE', 'name', 'FT Rice – 200 g', 'quantity', 1, 'unit', 'kg',
    'price_tier_id', v_t200, 'base_price', 16, 'line_total', 16)));
  PERFORM pg_temp.check((SELECT cost_amount FROM loose_sale_tracking WHERE invoice_no = 'FT-6') = 12, 'new sale costed at ₹60/kg = ₹12');

  -- Validation of the price list
  failed := false;
  BEGIN
    PERFORM rnr_save_stock_items(v_rice, jsonb_build_array(jsonb_build_object(
      'id', v_loose, 'sell_type', 'LOOSE', 'unit', 'kg', 'pricing_mode', 'FIXED', 'price_tiers', '[]'::jsonb)), 'admin');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE '%at least one fixed quantity%';
  END;
  PERFORM pg_temp.check(failed, 'fixed pricing needs at least one price');
  failed := false;
  BEGIN
    PERFORM rnr_save_stock_items(v_rice, jsonb_build_array(jsonb_build_object(
      'id', v_loose, 'sell_type', 'LOOSE', 'unit', 'kg', 'pricing_mode', 'FIXED',
      'price_tiers', jsonb_build_array(jsonb_build_object('qty_base', 100000, 'price', 0)))), 'admin');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE '%greater than 0%';
  END;
  PERFORM pg_temp.check(failed, 'a fixed price of 0 is refused');

  -- Customer returns 100 g from FT-1: tracked at FT-1's own price and cost
  PERFORM rnr_adjust_stock(v_loose, 'CUSTOMER_RETURN', 100000, 'FT-1', NULL, 'admin', 'ft-ret-1');
  SELECT * INTO t FROM loose_sale_tracking WHERE invoice_no = 'FT-1' AND kind = 'RETURN';
  PERFORM pg_temp.check(t.qty_base = -100000 AND t.revenue = -7.5 AND t.cost_amount = -5 AND t.gross_profit = -2.5,
    'return tracked: -100 g, -₹7.50 revenue, -₹5 cost');
  PERFORM rnr_adjust_stock(v_loose, 'CUSTOMER_RETURN', 100000, 'FT-1', NULL, 'admin', 'ft-ret-1');
  PERFORM pg_temp.check((SELECT count(*) FROM loose_sale_tracking WHERE invoice_no = 'FT-1' AND kind = 'RETURN') = 1, 'retried return tracked once');

  -- Cancel FT-1: only the 100 g not yet returned goes back
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 99300000, 'before cancel: 99.3 kg');
  r := rnr_void_sale('FT-1', 'admin', 'Test cancel');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 99400000, 'cancel restores the 100 g still out');
  PERFORM pg_temp.check((SELECT bool_and(reversed_at IS NOT NULL) FROM loose_sale_tracking WHERE invoice_no = 'FT-1'), 'cancel marks tracking rows reversed');
  PERFORM pg_temp.check((SELECT count(*) FROM inventory_logs WHERE movement_type = 'VOID' AND reference_id = 'FT-1') = 1, 'cancel logged as a movement');
  r := rnr_void_sale('FT-1', 'admin', 'again');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_loose) = 99400000, 'cancelling twice restores once');

  -- Packaged products: unchanged behaviour, and cancel puts packs back
  INSERT INTO products (name, item_type) VALUES ('FT Soap', 'product') RETURNING id INTO v_soap;
  PERFORM rnr_save_stock_items(v_soap, jsonb_build_array(jsonb_build_object(
    'sell_type', 'PACKAGED', 'unit', 'piece', 'pack_size', 1, 'pack_type', 'piece', 'opening_qty', 10, 'selling_price', 40)), 'admin');
  SELECT id INTO v_pack FROM product_stock_items WHERE product_id = v_soap;
  r := pg_temp.sale('FT-7', jsonb_build_array(jsonb_build_object(
    'stock_item_id', v_pack, 'sell_type', 'PACKAGED', 'name', 'FT Soap', 'quantity', 3, 'unit', 'piece', 'base_price', 40)));
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 7, 'packaged sale 10 -> 7');
  PERFORM pg_temp.check((SELECT count(*) FROM loose_sale_tracking WHERE invoice_no = 'FT-7') = 0, 'packaged sales are not in loose tracking');
  r := rnr_void_sale('FT-7', 'admin', NULL);
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 10, 'cancel puts 3 packs back');

  failed := false;
  BEGIN
    PERFORM rnr_save_stock_items(v_soap, jsonb_build_array(jsonb_build_object(
      'id', v_pack, 'sell_type', 'PACKAGED', 'unit', 'piece', 'pack_size', 1, 'pricing_mode', 'FIXED')), 'admin');
  EXCEPTION WHEN OTHERS THEN failed := SQLERRM LIKE '%only for loose%';
  END;
  PERFORM pg_temp.check(failed, 'fixed pricing refused for packaged items');

  -- Per-unit loose items still work and are tracked
  PERFORM rnr_save_stock_items(v_soap, jsonb_build_array(
    jsonb_build_object('id', v_pack, 'sell_type', 'PACKAGED', 'unit', 'piece', 'pack_size', 1, 'pack_type', 'piece', 'selling_price', 40),
    jsonb_build_object('sell_type', 'LOOSE', 'unit', 'l', 'opening_qty', 5000, 'cost_price', 100, 'selling_price', 400)), 'admin');
  r := pg_temp.sale('FT-8', jsonb_build_array(jsonb_build_object(
    'stock_item_id', (SELECT id FROM product_stock_items WHERE product_id = v_soap AND sell_type = 'LOOSE'),
    'sell_type', 'LOOSE', 'name', 'FT Oil', 'quantity', 0.25, 'unit', 'l', 'base_price', 400, 'line_total', 100)));
  SELECT * INTO t FROM loose_sale_tracking WHERE invoice_no = 'FT-8';
  PERFORM pg_temp.check(t.qty_base = 250 AND t.revenue = 100 AND t.cost_amount = 25 AND t.gross_profit = 75 AND t.pricing_mode = 'PER_UNIT',
    'per-litre loose sale tracked: 250 ml, ₹100 revenue, ₹25 cost');
END $$;

ROLLBACK;
