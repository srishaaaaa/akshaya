-- ============================================================================
-- AKSHAYA PRODUCTS - NUMBERS LIKE INV-2026-00001 AND QT-2026-00001
-- 2026-12-22   (run AFTER 2026-12-20_retail_wholesale_gst_invoices.sql)
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again. No table, column or row is changed or deleted: every invoice and
-- quotation already saved keeps the number it has.
--
-- What it changes, for NEW documents only
--   Q1. Quotations: QT-<year>-00001 (was QT000001). Counting continues where it is, so after
--       QT00000004 comes QT-2026-00005. It never restarts, not even in a new year; only the
--       year in the number changes. It has its own sequence, separate from invoices.
--   Q2. Invoices: INV-<year>-00001 (was INV-<year>-000001). Counting continues where it is and,
--       as before, starts again at 1 each year.
-- Past 99999 both simply grow to 6 digits.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Q1. Quotation numbers
-- ----------------------------------------------------------------------------
-- A database sequence never gives the same value twice, even to counters saving at the same moment.
CREATE OR REPLACE FUNCTION public.rnr_next_quotation_no()
RETURNS TEXT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_no TEXT;
BEGIN
  v_no := nextval('public.quotation_no_seq')::TEXT;
  RETURN 'QT-' || to_char(NOW() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-' || lpad(v_no, GREATEST(5, length(v_no)), '0');
END;
$$;

-- The older styles (QT00000001, QT000001) stay valid beside the new one.
ALTER TABLE public.quotations DROP CONSTRAINT IF EXISTS quotations_no_format;
ALTER TABLE public.quotations ADD CONSTRAINT quotations_no_format CHECK (quotation_no ~ '^(QT[0-9]{6,}|QT-[0-9]{4}-[0-9]{5,})$');
ALTER TABLE public.quotations ALTER COLUMN quotation_no SET DEFAULT public.rnr_next_quotation_no();

-- ----------------------------------------------------------------------------
-- Q2. Invoice numbers
-- ----------------------------------------------------------------------------
-- Same counter and row lock as before; only the number of digits changes.
CREATE OR REPLACE FUNCTION public.rnr_next_invoice_no()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year INTEGER := EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kolkata'))::INTEGER;  -- the shop's year
  v_no   BIGINT;
  v_inv  TEXT;
BEGIN
  LOOP
    INSERT INTO public.invoice_counters (year, last_no) VALUES (v_year, 1)
    ON CONFLICT (year) DO UPDATE SET last_no = public.invoice_counters.last_no + 1, updated_at = NOW()
    RETURNING last_no INTO v_no;
    v_inv := 'INV-' || v_year::TEXT || '-' || lpad(v_no::TEXT, GREATEST(5, length(v_no::TEXT)), '0');
    -- Never hand out a number an older bill already has.
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE invoice_no = v_inv);
  END LOOP;
  RETURN v_inv;
END;
$$;

-- What the next invoice will probably be called (shown in Billing; takes nothing).
-- Skips numbers already used, like the function above, so the preview matches the saved bill.
CREATE OR REPLACE FUNCTION public.rnr_peek_invoice_no()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year INTEGER := EXTRACT(YEAR FROM (NOW() AT TIME ZONE 'Asia/Kolkata'))::INTEGER;
  v_no   BIGINT;
  v_inv  TEXT;
BEGIN
  SELECT last_no INTO v_no FROM public.invoice_counters WHERE year = v_year;
  v_no := COALESCE(v_no, 0);
  LOOP
    v_no := v_no + 1;
    v_inv := 'INV-' || v_year::TEXT || '-' || lpad(v_no::TEXT, GREATEST(5, length(v_no::TEXT)), '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE invoice_no = v_inv);
  END LOOP;
  RETURN v_inv;
END;
$$;

-- ----------------------------------------------------------------------------
-- Permissions (the browser can preview an invoice number, never take one)
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.rnr_next_quotation_no() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rnr_next_invoice_no() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rnr_peek_invoice_no() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- Quick check after running:
--   SELECT public.rnr_peek_invoice_no();   -- INV-2026-0000N (5 digits), takes nothing
