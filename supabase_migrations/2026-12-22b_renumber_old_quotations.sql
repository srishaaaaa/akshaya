-- ============================================================================
-- AKSHAYA PRODUCTS - OLD QUOTATION NUMBERS TO THE NEW STYLE
-- 2026-12-22   (run AFTER 2026-12-22_five_digit_numbers.sql)
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run. Safe to run again.
--
--   QT00000001 -> QT-2026-00001,  QT00000004 -> QT-2026-00004, and so on: the same number,
--   with the year the quotation was made. The "From QT..." line on invoices made from those
--   quotations changes with it. Prices, items, dates, status and invoice numbers stay as they are.
--   New quotations continue counting after the last one.
--
-- The old numbers are kept in public.backup_20261222_quotation_numbers. If anything clashes,
-- the whole script stops and nothing is changed.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.backup_20261222_quotation_numbers (
  quotation_id UUID PRIMARY KEY,
  old_no       TEXT NOT NULL,
  new_no       TEXT NOT NULL UNIQUE,
  changed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
REVOKE ALL ON public.backup_20261222_quotation_numbers FROM anon, authenticated;
ALTER TABLE public.backup_20261222_quotation_numbers ENABLE ROW LEVEL SECURITY;

LOCK TABLE public.quotations IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO public.backup_20261222_quotation_numbers (quotation_id, old_no, new_no)
SELECT id, quotation_no,
       'QT-' || to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-'
             || lpad(n, GREATEST(5, length(n)), '0')
FROM (SELECT id, quotation_no, created_at, (substr(quotation_no, 3)::BIGINT)::TEXT AS n
      FROM public.quotations WHERE quotation_no ~ '^QT[0-9]{6,}$') q;

UPDATE public.quotations q
SET quotation_no = b.new_no
FROM public.backup_20261222_quotation_numbers b
WHERE b.quotation_id = q.id AND q.quotation_no = b.old_no;

UPDATE public.orders o
SET split_details = jsonb_set(o.split_details, '{quotation_no}', to_jsonb(b.new_no))
FROM public.backup_20261222_quotation_numbers b
WHERE o.split_details->>'quotation_id' = b.quotation_id::TEXT
  AND o.split_details->>'quotation_no' = b.old_no;

COMMIT;

-- What was changed:
SELECT old_no, new_no FROM public.backup_20261222_quotation_numbers ORDER BY new_no;
