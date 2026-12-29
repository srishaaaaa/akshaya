-- ============================================================================
-- AKSHAYA PRODUCTS - ONE INVOICE NUMBER FOR BILLS, ADVANCE ORDERS AND CREDITS
-- 2026-12-23   (run AFTER 2026-12-22_five_digit_numbers.sql)
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again. It only adds three functions: no table, column or row is changed or
-- deleted, and every number already given out stays as it is.
--
--   R1. rnr_save_advance_order    An advance order takes the next INV number from the same counter
--                                 as normal and credit bills, when it is saved.
--   R2. rnr_settle_advance        Receiving the balance turns that same bill into the tax invoice.
--                                 It keeps its number and its record id. Stock is taken here, once.
--   R3. rnr_record_credit_payment Part or full payment of a credit bill. The number never changes.
--
-- Advance orders saved earlier with a DEP number are not touched: they are settled the way they
-- always were, and get their invoice number at that moment.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- R1. Save an advance order (all-or-nothing)
--   p_order   : the bill, as for rnr_record_sale (client_ref is required: the same client_ref
--               never saves twice, it returns the first advance order)
--   p_items   : the lines (saved with the order; stock is only taken when the balance is received)
--   p_advance : { expected_delivery_date, remarks }
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_save_advance_order(
  p_order   JSONB,
  p_items   JSONB,
  p_advance JSONB DEFAULT '{}'::jsonb,
  p_actor   TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client  TEXT := NULLIF(trim(COALESCE(p_order->>'client_ref', '')), '');
  v_ord     JSONB := p_order;
  v_order   public.orders;
  v_total   NUMERIC := round(COALESCE(NULLIF(p_order->>'total', '')::NUMERIC, 0), 2);
  v_deposit NUMERIC := round(COALESCE(NULLIF(p_order->>'amount_paid', '')::NUMERIC, 0), 2);
  v_calc    JSONB;
  v_disc    NUMERIC;
  v_invoice TEXT;
  v_cols    TEXT;
  v_redeem  JSONB;
BEGIN
  IF v_client IS NULL THEN
    RAISE EXCEPTION 'INVALID_SALE: a bill reference is required';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'INVALID_SALE: The advance order has no items.';
  END IF;

  -- Two clicks on Save wait here; the second one gets the first one's advance order back.
  PERFORM pg_advisory_xact_lock(hashtext('rnr_sale:' || v_client));
  SELECT * INTO v_order FROM public.orders WHERE client_ref = v_client LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('order', to_jsonb(v_order), 'duplicate', true);
  END IF;

  IF COALESCE(p_order->>'tax_version', '') = '2' THEN
    v_disc := COALESCE(NULLIF(p_order->'split_details'->>'manual_discount', '')::NUMERIC, 0)
            + COALESCE(NULLIF(p_order->'split_details'->>'coupon_discount', '')::NUMERIC, 0);
    v_calc := public.rnr_bill_calc(p_items, v_disc, COALESCE(NULLIF(p_order->>'delivery_charge', '')::NUMERIC, 0));
    IF abs(v_total - (v_calc->>'grand_total')::NUMERIC) > 0.005 THEN
      RAISE EXCEPTION 'INVALID_TOTALS: The bill total ₹% does not match the item prices, GST and discounts (₹%). Refresh billing and try again.',
        to_char(v_total, 'FM999999990.00'), to_char((v_calc->>'grand_total')::NUMERIC, 'FM999999990.00');
    END IF;
  END IF;
  IF v_deposit <= 0 OR v_deposit > v_total THEN
    RAISE EXCEPTION 'INVALID_SALE: The deposit must be more than 0 and not more than the order total.';
  END IF;

  -- Everything checked: take the number, inside this transaction (a failed save gives it back).
  v_invoice := public.rnr_next_invoice_no();
  v_ord := v_ord || jsonb_build_object(
    'invoice_no', v_invoice,
    'order_type', 'ADVANCE',
    'is_advance', true,
    'status', 'PENDING',
    'items', p_items,
    'total', v_total,
    'amount_paid', v_deposit,
    'cash_received', v_deposit,
    'balance_due', v_total - v_deposit
  );
  SELECT string_agg(quote_ident(c.column_name), ', ') INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'orders'
    AND v_ord ? c.column_name
    AND c.is_generated = 'NEVER';
  EXECUTE format(
    'INSERT INTO public.orders (%1$s) SELECT %1$s FROM jsonb_populate_record(NULL::public.orders, $1) RETURNING *',
    v_cols
  ) INTO v_order USING v_ord;

  -- The deposit record, tied to the bill by the same number.
  INSERT INTO public.advance_orders (
    deposit_id, invoice_number, customer_name, phone, address, product_name, products,
    total_amount, deposit_amount, expected_delivery_date, remarks, status, created_at
  ) VALUES (
    v_invoice, v_invoice, v_order.customer_name, COALESCE(v_order.phone, ''), COALESCE(v_order.address, ''),
    COALESCE(p_items->0->>'name', 'Item'), p_items,
    v_total, v_deposit,
    COALESCE(NULLIF(p_advance->>'expected_delivery_date', '')::DATE, (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE + 7),
    COALESCE(p_advance->>'remarks', ''), 'pending_deposit', v_order.created_at
  );

  -- The coupon is counted now, once for this number. Raises (and undoes everything) if not valid.
  v_redeem := public.rnr_redeem_coupon_for_order(p_order, v_order, NULL);

  RETURN jsonb_build_object('order', to_jsonb(v_order), 'duplicate', false, 'coupon', v_redeem);
END;
$$;

-- ----------------------------------------------------------------------------
-- R2. Receive the balance of an advance order
--   Works on advance orders saved by R1. The open bill is replaced by the final one in a single
--   step, through the normal sale function (checks GST and totals, locks and takes the stock).
--   Same invoice number, same record id. If anything fails, the advance order stays open.
--   Settling twice returns the first result and takes no stock again.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_settle_advance(
  p_invoice TEXT,
  p_order   JSONB,
  p_items   JSONB,
  p_actor   TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice TEXT := NULLIF(trim(COALESCE(p_invoice, '')), '');
  v_adv     public.advance_orders;
  v_old     public.orders;
  v_new     public.orders;
  v_sale    JSONB;
BEGIN
  SELECT * INTO v_adv FROM public.advance_orders WHERE deposit_id = v_invoice FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_SALE: Advance order % was not found.', COALESCE(v_invoice, '');
  END IF;
  SELECT * INTO v_old FROM public.orders WHERE invoice_no = v_invoice FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_SALE: The bill of advance order % was not found.', v_invoice;
  END IF;
  IF upper(COALESCE(v_old.status, '')) = 'COMPLETED' THEN
    RETURN jsonb_build_object('order', to_jsonb(v_old), 'duplicate', true);
  END IF;
  IF upper(COALESCE(v_old.status, '')) = 'CANCELLED' OR v_adv.status = 'cancelled' THEN
    RAISE EXCEPTION 'INVALID_SALE: Advance order % is cancelled.', v_invoice;
  END IF;
  IF abs(COALESCE(NULLIF(p_order->>'total', '')::NUMERIC, -1) - v_old.total) > 0.005 THEN
    RAISE EXCEPTION 'INVALID_TOTALS: The final bill (₹%) does not match advance order % (₹%). Refresh and try again.',
      COALESCE(p_order->>'total', '0'), v_invoice, to_char(v_old.total, 'FM999999990.00');
  END IF;

  DELETE FROM public.orders WHERE id = v_old.id;
  v_sale := public.rnr_record_sale(
    p_order || jsonb_build_object(
      'id', v_old.id,
      'invoice_no', v_invoice,
      'client_ref', v_old.client_ref,
      'coupon_code', v_old.coupon_code,
      'notes', v_old.notes,
      'reference_number', v_old.reference_number,
      'deposit_amount', v_old.amount_paid,
      'split_details', COALESCE(p_order->'split_details', '{}'::jsonb)
                       || jsonb_build_object('advance_booked_at', v_old.created_at)
    ),
    p_items,
    p_actor
  );
  v_new := jsonb_populate_record(NULL::public.orders, v_sale->'order');

  UPDATE public.advance_orders
     SET status = 'completed',
         deposit_amount = v_new.total,
         completed_order_id = v_new.id::TEXT,
         invoice_number = v_invoice,
         completed_at = NOW(),
         updated_at = NOW()
   WHERE id = v_adv.id;

  RETURN v_sale;
END;
$$;

-- ----------------------------------------------------------------------------
-- R3. Receive money against a credit bill (part or full)
--   p_amount : what is paid now; empty = the whole balance
--   p_mode   : CASH | GPAY | SPLIT (p_cash + p_gpay must add up to p_amount)
--   p_key    : retry key; the same key is never counted twice
--   Every payment is kept in split_details.credit_payments. split_details.settle holds the running
--   cash / GPay totals the invoices and analytics already read.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rnr_record_credit_payment(
  p_order_id TEXT,
  p_mode     TEXT DEFAULT 'CASH',
  p_amount   NUMERIC DEFAULT NULL,
  p_cash     NUMERIC DEFAULT 0,
  p_gpay     NUMERIC DEFAULT 0,
  p_key      TEXT DEFAULT NULL,
  p_actor    TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order   public.orders;
  v_mode    TEXT := upper(COALESCE(NULLIF(trim(p_mode), ''), 'CASH'));
  v_details JSONB;
  v_list    JSONB;
  v_total   NUMERIC;
  v_paid    NUMERIC;
  v_balance NUMERIC;
  v_amount  NUMERIC;
  v_cash    NUMERIC;
  v_gpay    NUMERIC;
  v_all_c   NUMERIC;
  v_all_g   NUMERIC;
  v_left    NUMERIC;
  v_at      TEXT := to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  SELECT * INTO v_order FROM public.orders
  WHERE id::TEXT = p_order_id OR invoice_no = p_order_id
  ORDER BY (id::TEXT = p_order_id) DESC
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_PAYMENT: Credit bill % was not found.', p_order_id;
  END IF;
  v_details := COALESCE(v_order.split_details, '{}'::jsonb);
  v_list := COALESCE(v_details->'credit_payments', '[]'::jsonb);

  IF NULLIF(p_key, '') IS NOT NULL
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_list) e WHERE e->>'key' = p_key) THEN
    RETURN jsonb_build_object('order', to_jsonb(v_order), 'duplicate', true);
  END IF;
  IF NOT (v_order.is_credit OR upper(COALESCE(v_order.payment_mode, '')) = 'CREDIT'
          OR upper(COALESCE(v_order.payment_method, '')) = 'CREDIT') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT: % is not a credit bill.', v_order.invoice_no;
  END IF;
  IF upper(COALESCE(v_order.status, '')) = 'CANCELLED' THEN
    RAISE EXCEPTION 'INVALID_PAYMENT: % is cancelled.', v_order.invoice_no;
  END IF;
  IF upper(COALESCE(v_order.status, '')) = 'COMPLETED' OR v_order.credit_status = 'paid' THEN
    RAISE EXCEPTION 'INVALID_PAYMENT: % is already fully paid.', v_order.invoice_no;
  END IF;
  IF v_mode NOT IN ('CASH', 'GPAY', 'SPLIT') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT: Unknown payment method %.', p_mode;
  END IF;

  v_total   := COALESCE(NULLIF(v_order.total, 0), v_order.grand_total, 0);
  v_paid    := COALESCE(v_order.amount_paid, 0);
  v_balance := GREATEST(0, round(v_total - v_paid, 2));
  v_amount  := round(COALESCE(p_amount, v_balance), 2);
  IF v_amount <= 0 OR v_amount > v_balance THEN
    RAISE EXCEPTION 'INVALID_PAYMENT: Enter an amount between ₹0.01 and the balance of ₹%.', to_char(v_balance, 'FM999999990.00');
  END IF;
  IF v_mode = 'SPLIT' THEN
    v_cash := round(COALESCE(p_cash, 0), 2);
    v_gpay := round(COALESCE(p_gpay, 0), 2);
    IF v_cash < 0 OR v_gpay < 0 OR v_cash + v_gpay <> v_amount THEN
      RAISE EXCEPTION 'INVALID_PAYMENT: Cash + GPay must add up to ₹%.', to_char(v_amount, 'FM999999990.00');
    END IF;
  ELSIF v_mode = 'GPAY' THEN
    v_cash := 0; v_gpay := v_amount;
  ELSE
    v_cash := v_amount; v_gpay := 0;
  END IF;

  v_list := v_list || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'at', v_at, 'mode', v_mode, 'cash', v_cash, 'gpay', v_gpay, 'amount', v_amount,
    'by', NULLIF(trim(COALESCE(p_actor, '')), ''), 'key', NULLIF(p_key, ''))));
  SELECT COALESCE(SUM((e->>'cash')::NUMERIC), 0), COALESCE(SUM((e->>'gpay')::NUMERIC), 0)
    INTO v_all_c, v_all_g FROM jsonb_array_elements(v_list) e;
  v_left := round(v_balance - v_amount, 2);

  UPDATE public.orders
     SET amount_paid    = v_paid + v_amount,
         cash_received  = v_paid + v_amount,
         balance_due    = v_left,
         status         = CASE WHEN v_left = 0 THEN 'COMPLETED' ELSE status END,
         credit_status  = CASE WHEN v_left = 0 THEN 'paid' ELSE 'outstanding' END,
         credit_paid_at = CASE WHEN v_left = 0 THEN NOW() ELSE credit_paid_at END,
         updated_at     = NOW(),
         split_details  = v_details || jsonb_build_object(
           'credit_payments', v_list,
           'settle', jsonb_build_object(
             'mode', CASE WHEN v_all_c > 0 AND v_all_g > 0 THEN 'SPLIT' WHEN v_all_g > 0 THEN 'GPAY' ELSE 'CASH' END,
             'cash', v_all_c, 'gpay', v_all_g, 'amount', v_all_c + v_all_g, 'at', v_at))
   WHERE id = v_order.id
  RETURNING * INTO v_order;

  RETURN jsonb_build_object('order', to_jsonb(v_order), 'duplicate', false);
END;
$$;

-- ----------------------------------------------------------------------------
-- Permissions (same model as rnr_record_sale: the app calls these from its server)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.rnr_save_advance_order(JSONB, JSONB, JSONB, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rnr_settle_advance(TEXT, JSONB, JSONB, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rnr_record_credit_payment(TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rnr_save_advance_order(JSONB, JSONB, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_settle_advance(TEXT, JSONB, JSONB, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_record_credit_payment(TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Quick check after running (should list the three functions):
--   SELECT proname FROM pg_proc WHERE proname IN ('rnr_save_advance_order', 'rnr_settle_advance', 'rnr_record_credit_payment');
