-- =============================================================================
-- AKSHAYA PRODUCTS: random document numbers (the shop's original style)
--   Bills, credit bills, advances : INV-2026-HGWIW
--   Quotations                    : QT-2026-HRYEJ
-- Replaces the running counter (INV-2026-00001). Safe to run again.
-- =============================================================================

-- Five random characters from A-Z and 0-9.
CREATE OR REPLACE FUNCTION public.akshaya_random_code()
RETURNS TEXT
LANGUAGE sql
VOLATILE
AS $$
  SELECT string_agg(substr('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 1 + floor(random() * 36)::int, 1), '')
  FROM generate_series(1, 5);
$$;

-- Next bill number: INV-<year>-<5 random>, never one already used by a bill or an advance.
CREATE OR REPLACE FUNCTION public.rnr_next_invoice_no()
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year TEXT := to_char(NOW() AT TIME ZONE 'Asia/Kolkata', 'YYYY');
  v_inv  TEXT;
BEGIN
  LOOP
    v_inv := 'INV-' || v_year || '-' || public.akshaya_random_code();
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE invoice_no = v_inv)
          AND NOT EXISTS (SELECT 1 FROM public.advance_orders WHERE invoice_number = v_inv);
  END LOOP;
  RETURN v_inv;
END;
$$;

-- A random number cannot be previewed: billing shows the number once the bill is saved.
CREATE OR REPLACE FUNCTION public.rnr_peek_invoice_no()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$ SELECT NULL::TEXT $$;

-- Next quotation number: QT-<year>-<5 random>.
CREATE OR REPLACE FUNCTION public.rnr_next_quotation_no()
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year TEXT := to_char(NOW() AT TIME ZONE 'Asia/Kolkata', 'YYYY');
  v_no   TEXT;
BEGIN
  LOOP
    v_no := 'QT-' || v_year || '-' || public.akshaya_random_code();
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.quotations WHERE quotation_no = v_no);
  END LOOP;
  RETURN v_no;
END;
$$;

ALTER TABLE public.quotations DROP CONSTRAINT IF EXISTS quotations_no_format;
ALTER TABLE public.quotations ADD CONSTRAINT quotations_no_format
  CHECK (quotation_no ~ '^(QT[0-9]{6,}|QT-[0-9]{4}-[0-9]{5,}|QT-[0-9]{4}-[A-Z0-9]{5})$');

-- Single panel: the old Wholesale bills (WS-2026-XXXXX) become INV-2026-XXXXX, same code.
DO $$
DECLARE r RECORD; v_new TEXT;
BEGIN
  FOR r IN SELECT id, invoice_no FROM public.orders WHERE invoice_no LIKE 'WS-%' LOOP
    v_new := 'INV-' || substr(r.invoice_no, 4);
    WHILE EXISTS (SELECT 1 FROM public.orders WHERE invoice_no = v_new) LOOP
      v_new := 'INV-' || split_part(r.invoice_no, '-', 2) || '-' || public.akshaya_random_code();
    END LOOP;
    UPDATE public.orders              SET invoice_no = v_new           WHERE id = r.id;
    UPDATE public.coupon_redemptions  SET invoice_no = v_new           WHERE invoice_no = r.invoice_no;
    UPDATE public.loose_sale_tracking SET invoice_no = v_new           WHERE invoice_no = r.invoice_no;
    UPDATE public.quotations          SET converted_invoice_no = v_new WHERE converted_invoice_no = r.invoice_no;
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION public.rnr_peek_invoice_no() TO anon, authenticated;
