-- Database tests for supabase_migrations/2026-12-23_one_invoice_number.sql
-- (one INV sequence for bills, advance orders and credits; settling and paying never change the number).
-- Run against a SCRATCH database that has supabase_NEW_PROJECT_SETUP.sql applied (never production):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/one_invoice_number.test.sql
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

-- A bill / advance order as the app sends it.
CREATE OR REPLACE FUNCTION pg_temp.bill(p_ref TEXT, p_items JSONB, p_total NUMERIC, p_extra JSONB DEFAULT '{}'::jsonb)
RETURNS JSONB LANGUAGE sql AS $$
  SELECT jsonb_build_object('invoice_no', 'AUTO', 'client_ref', p_ref, 'customer_name', 'Test', 'phone', '9876543210',
                            'status', 'COMPLETED', 'order_type', 'pos_sale', 'tax_version', '2',
                            'payment_mode', 'CASH', 'total', p_total, 'items', p_items, 'created_at', NOW()) || p_extra
$$;

DO $$
DECLARE
  v_year  TEXT := to_char(timezone('Asia/Kolkata', now()), 'YYYY');
  v_prod  UUID;
  v_pack  UUID;
  v_items JSONB;
  r       JSONB;
  r2      JSONB;
  v_a     TEXT;  -- advance order number
  v_id    UUID;
  v_c     TEXT;  -- credit bill number
  v_n     BIGINT;
  v_old   BIGINT;
BEGIN
  INSERT INTO orders (invoice_no, customer_name, phone, status, total) VALUES
    ('INV-' || v_year || '-48213', 'Old bill', '9000000001', 'COMPLETED', 10),
    ('DEP-' || v_year || '-48999', 'Old advance', '9000000001', 'PENDING', 10);
  SELECT count(*) INTO v_old FROM orders;
  DELETE FROM invoice_counters;

  INSERT INTO products (name, item_type, category) VALUES ('One Number Test', 'product', 'Spices') RETURNING id INTO v_prod;
  PERFORM rnr_save_stock_items(v_prod, jsonb_build_array(
    jsonb_build_object('sell_type', 'PACKAGED', 'unit', 'g', 'pack_size', 50, 'pack_type', 'packet', 'opening_qty', 10,
      'selling_price', 60, 'cost_price', 30)), 'admin');
  SELECT id INTO v_pack FROM product_stock_items WHERE product_id = v_prod;
  v_items := jsonb_build_array(jsonb_build_object('stock_item_id', v_pack, 'product_id', v_prod, 'name', 'One Number Test',
    'quantity', 2, 'price', 60, 'gst_rate', 0, 'tax_mode', 'inclusive', 'price_type', 'RETAIL'));

  -- ── Normal bill, advance order, credit bill: three numbers in a row ──────────────
  r := rnr_record_sale(pg_temp.bill('ON:1', v_items, 120), v_items, 'admin');
  PERFORM pg_temp.check(r->'order'->>'invoice_no' = 'INV-' || v_year || '-00001', 'normal bill takes the first number');

  r := rnr_save_advance_order(pg_temp.bill('ON:2', v_items, 120, '{"amount_paid": 50}'), v_items,
                              '{"expected_delivery_date": "2027-01-05", "remarks": "Call first"}', 'sales');
  v_a := r->'order'->>'invoice_no';
  v_id := (r->'order'->>'id')::UUID;
  PERFORM pg_temp.check(v_a = 'INV-' || v_year || '-00002', 'advance order takes the next number');
  PERFORM pg_temp.check((r->'order'->>'status') = 'PENDING' AND (r->'order'->>'balance_due')::NUMERIC = 70, 'advance order is open with the balance due');
  PERFORM pg_temp.check((SELECT deposit_id = v_a AND invoice_number = v_a AND deposit_amount = 50 AND expected_delivery_date = '2027-01-05'
                         FROM advance_orders WHERE deposit_id = v_a), 'deposit record carries the same number');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 8, 'an open advance order takes no stock');

  r := rnr_record_sale(pg_temp.bill('ON:3', v_items, 120, '{"status":"PENDING","payment_mode":"CREDIT","is_credit":true,"credit_status":"outstanding","amount_paid":0,"balance_due":120}'), v_items, 'admin');
  v_c := r->'order'->>'invoice_no';
  PERFORM pg_temp.check(v_c = 'INV-' || v_year || '-00003', 'credit bill takes the next number');

  -- ── Retries and refused saves use no number ──────────────────────────────────────
  r2 := rnr_save_advance_order(pg_temp.bill('ON:2', v_items, 120, '{"amount_paid": 50}'), v_items, '{}', 'sales');
  PERFORM pg_temp.check((r2->>'duplicate')::BOOLEAN AND r2->'order'->>'invoice_no' = v_a, 'saving the same advance order twice returns the first one');
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_save_advance_order(%L, %L)', pg_temp.bill('ON:4', v_items, 120, '{"amount_paid": 130}'), v_items), 'INVALID_SALE:%'), 'deposit above the total is refused');
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_save_advance_order(%L, %L)', pg_temp.bill('ON:4', v_items, 99, '{"amount_paid": 50}'), v_items), 'INVALID_TOTALS:%'), 'wrong total is refused');
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_save_advance_order(%L, %L)', pg_temp.bill('ON:4', v_items, 120, '{"amount_paid": 50, "coupon_code": "NOSUCHCODE"}'), v_items), '%COUPON%'), 'unknown coupon is refused');
  PERFORM pg_temp.check(rnr_peek_invoice_no() = 'INV-' || v_year || '-00004', 'refused and repeated saves use no number');

  -- ── Settling the advance order ───────────────────────────────────────────────────
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_settle_advance(%L, %L, %L)', v_a, pg_temp.bill('X', v_items, 60), v_items), 'INVALID_TOTALS:%'), 'settling with another total is refused');
  PERFORM pg_temp.check((SELECT status FROM orders WHERE invoice_no = v_a) = 'PENDING', 'a refused settlement leaves the order open');
  r := rnr_settle_advance(v_a, pg_temp.bill('X', v_items, 120, '{"amount_paid":120,"split_details":{"advance_paid":50}}'), v_items, 'sales');
  PERFORM pg_temp.check(r->'order'->>'invoice_no' = v_a AND (r->'order'->>'id')::UUID = v_id, 'settled bill keeps its number and record id');
  PERFORM pg_temp.check((SELECT count(*) FROM orders WHERE invoice_no = v_a) = 1, 'one bill per number after settlement');
  PERFORM pg_temp.check((SELECT status = 'completed' AND invoice_number = v_a FROM advance_orders WHERE deposit_id = v_a), 'advance order is completed under the same number');
  PERFORM pg_temp.check((SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 4, 'stock is taken at settlement');
  r2 := rnr_settle_advance(v_a, pg_temp.bill('X', v_items, 120), v_items, 'sales');
  PERFORM pg_temp.check((r2->>'duplicate')::BOOLEAN AND (SELECT stock_qty FROM product_stock_items WHERE id = v_pack) = 4, 'settling twice changes nothing');

  -- ── Credit bill: part payment, then the rest ─────────────────────────────────────
  r := rnr_record_credit_payment(v_c, 'CASH', 40, 0, 0, 'K1', 'admin');
  PERFORM pg_temp.check(r->'order'->>'invoice_no' = v_c AND r->'order'->>'status' = 'PENDING' AND (r->'order'->>'balance_due')::NUMERIC = 80, 'part payment keeps the number and the bill open');
  r := rnr_record_credit_payment(v_c, 'CASH', 40, 0, 0, 'K1', 'admin');
  PERFORM pg_temp.check((r->>'duplicate')::BOOLEAN AND (r->'order'->>'amount_paid')::NUMERIC = 40, 'the same payment is never counted twice');
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_record_credit_payment(%L, ''CASH'', 80.01)', v_c), 'INVALID_PAYMENT:%'), 'more than the balance is refused');
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_record_credit_payment(%L, ''SPLIT'', 80, 30, 40)', v_c), 'INVALID_PAYMENT:%'), 'a split that does not add up is refused');
  r := rnr_record_credit_payment(v_c, 'SPLIT', NULL, 30, 50, 'K2', 'admin');
  PERFORM pg_temp.check(r->'order'->>'invoice_no' = v_c AND r->'order'->>'status' = 'COMPLETED' AND r->'order'->>'credit_status' = 'paid'
                        AND (r->'order'->>'balance_due')::NUMERIC = 0, 'final payment closes the bill under the same number');
  PERFORM pg_temp.check(jsonb_array_length(r->'order'->'split_details'->'credit_payments') = 2
                        AND (r->'order'->'split_details'->'settle'->>'cash')::NUMERIC = 70
                        AND (r->'order'->'split_details'->'settle'->>'gpay')::NUMERIC = 50, 'both payments are kept, with cash and GPay totals');
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_record_credit_payment(%L)', v_c), 'INVALID_PAYMENT:%'), 'a paid bill takes no more payments');
  PERFORM pg_temp.check(pg_temp.fails(format('SELECT rnr_record_credit_payment(%L)', v_a), 'INVALID_PAYMENT:%'), 'a normal bill takes no credit payment');

  -- ── Quotations stay apart, history stays as it was ───────────────────────────────
  PERFORM rnr_save_quotation(jsonb_build_object('customer_name', 'Q', 'phone', '9000000000', 'quotation_date', CURRENT_DATE, 'valid_until', CURRENT_DATE + 30),
                             '[{"name":"x","quantity":1,"rate":10}]'::jsonb, 'sales');
  PERFORM pg_temp.check(rnr_peek_invoice_no() = 'INV-' || v_year || '-00004', 'a quotation and all the payments used no invoice number');
  r := rnr_record_sale(pg_temp.bill('ON:5', v_items, 120), v_items, 'admin');
  PERFORM pg_temp.check(r->'order'->>'invoice_no' = 'INV-' || v_year || '-00004', 'the next bill continues the same sequence');
  PERFORM pg_temp.check((SELECT count(*) FROM orders WHERE invoice_no IN ('INV-' || v_year || '-48213', 'DEP-' || v_year || '-48999')) = 2, 'old numbers are untouched');
  SELECT count(*) INTO v_n FROM orders;
  PERFORM pg_temp.check(v_n = v_old + 4, 'four transactions made exactly four bills');
END $$;

ROLLBACK;
