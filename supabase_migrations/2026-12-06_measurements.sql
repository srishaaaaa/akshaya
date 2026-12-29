-- =============================================================================
-- Akshaya Products POS - Measurements module + branding clean-up
-- Date: 2026-12-06
--
-- SAFE TO RUN ON THE LIVE DATABASE. Purely additive:
--   * creates the measurement tables only if they are missing
--   * adds indexes, grants and the same "Allow all" policy the other POS tables use
--   * keeps a backup copy of store_settings before touching it
--   * renames the shop ONLY if it still carries the original app's name
-- It never deletes, resets or changes orders, invoices, invoice numbers,
-- amounts, customers, products, stock, staff or passcodes.
-- Re-running it is harmless.
--
-- BEFORE RUNNING: Supabase Dashboard -> Database -> Backups (or Project
-- Settings -> Database -> download a backup) so you have a full restore point.
-- To undo: run 2026-12-06_measurements_ROLLBACK.sql.
-- =============================================================================

BEGIN;

-- 1. Measurement records: one row per bill (or per manual entry), items in JSON.
CREATE TABLE IF NOT EXISTS public.measurement_orders (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no    TEXT NOT NULL,                      -- INV-... / DEP-... of the bill, or MEAS-... when entered without a bill
  order_kind    TEXT NOT NULL DEFAULT 'INVOICE' CHECK (order_kind IN ('INVOICE', 'ADVANCE')),
  customer_name TEXT NOT NULL DEFAULT 'Guest',
  phone         TEXT DEFAULT '',                    -- links the record to the customer (same key bills use)
  address       TEXT DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'CANCELLED')),
  items         JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_measurement_orders_created_at ON public.measurement_orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_measurement_orders_status     ON public.measurement_orders(status);
CREATE INDEX IF NOT EXISTS idx_measurement_orders_invoice_no ON public.measurement_orders(invoice_no);
CREATE INDEX IF NOT EXISTS idx_measurement_orders_phone      ON public.measurement_orders(phone);

-- 2. Shop-managed dropdown options (neck types, sleeve types, sleeve lengths).
CREATE TABLE IF NOT EXISTS public.measurement_options (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       TEXT NOT NULL CHECK (kind IN ('neck', 'sleeve_type', 'sleeve_length')),
  name       TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 1000,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, name)
);
ALTER TABLE public.measurement_options ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 1000;

-- 3. Same access rules as the other POS tables.
GRANT ALL ON public.measurement_orders, public.measurement_options TO anon, authenticated;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['measurement_orders', 'measurement_options'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "Allow all" ON public.%I', t);
    EXECUTE format('CREATE POLICY "Allow all" ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;

-- 4. Branding: back up store_settings, then replace the original app's shop
--    name only where it is still there. Any other name is left as it is.
CREATE TABLE IF NOT EXISTS public.backup_20261206_store_settings AS
  SELECT * FROM public.store_settings;
-- Keep the backup private (it holds passcode hashes): not readable through the app's API key.
REVOKE ALL ON public.backup_20261206_store_settings FROM anon, authenticated;
ALTER TABLE public.backup_20261206_store_settings ENABLE ROW LEVEL SECURITY;

UPDATE public.store_settings
   SET name = 'Akshaya Products'
 WHERE name ~* 'mr\.?\s*black';

COMMIT;

-- Check (read-only):
--   SELECT count(*) FROM public.measurement_orders;
--   SELECT name FROM public.store_settings;
--   SELECT count(*) FROM public.orders;   -- must be the same number as before
