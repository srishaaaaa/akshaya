-- A quotation turned into an advance order is marked Converted, with the advance's INV number.
-- (Bills and credit bills made from a quotation are already marked by rnr_convert_quotation.)
-- The app may only read quotations, so the change goes through this function. Safe to run again.

CREATE OR REPLACE FUNCTION public.akshaya_mark_quotation_converted(
  p_quotation_id UUID,
  p_invoice_no   TEXT,
  p_actor        TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q     public.quotations;
  v_order UUID;
  v_no    TEXT := NULLIF(trim(COALESCE(p_invoice_no, '')), '');
BEGIN
  SELECT * INTO v_q FROM public.quotations WHERE id = p_quotation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: This quotation no longer exists.';
  END IF;
  IF v_q.status = 'CONVERTED' THEN
    RETURN jsonb_build_object('already_converted', true, 'converted_invoice_no', v_q.converted_invoice_no);
  END IF;
  IF v_q.status <> 'OPEN' THEN
    RAISE EXCEPTION 'QUOTATION_LOCKED: % is % and cannot be converted.', v_q.quotation_no, lower(v_q.status);
  END IF;

  -- Only a number that really exists: an advance order or a bill.
  SELECT id INTO v_order FROM public.orders WHERE invoice_no = v_no LIMIT 1;
  IF v_order IS NULL AND NOT EXISTS (SELECT 1 FROM public.advance_orders WHERE deposit_id = v_no) THEN
    RAISE EXCEPTION 'INVALID_QUOTATION: % is not a saved bill or advance order.', COALESCE(v_no, '(no number)');
  END IF;

  UPDATE public.quotations SET
    status = 'CONVERTED',
    converted_invoice_no = v_no,
    converted_order_id = v_order,
    converted_at = NOW(),
    updated_by = NULLIF(trim(COALESCE(p_actor, '')), '')
  WHERE id = v_q.id;

  RETURN jsonb_build_object('already_converted', false, 'converted_invoice_no', v_no);
END;
$$;

REVOKE ALL ON FUNCTION public.akshaya_mark_quotation_converted(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.akshaya_mark_quotation_converted(UUID, TEXT, TEXT) TO anon, authenticated;
