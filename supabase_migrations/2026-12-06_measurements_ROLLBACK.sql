-- =============================================================================
-- ROLLBACK for 2026-12-06_measurements.sql
-- Only undoes what that migration added. Bills, payments, customers, products
-- and stock are not touched.
--
-- WARNING: step 2 permanently removes every saved measurement. Run it only
-- if you really want the Measurements module gone. Export first from the
-- Measurements tab (Export Excel) if you want to keep a copy.
-- =============================================================================

BEGIN;

-- 1. Put the shop name back exactly as it was before the migration.
UPDATE public.store_settings s
   SET name = b.name
  FROM public.backup_20261206_store_settings b
 WHERE s.id = b.id
   AND s.name IS DISTINCT FROM b.name;

-- 2. Remove the measurement tables (deletes all measurement records).
DROP TABLE IF EXISTS public.measurement_orders;
DROP TABLE IF EXISTS public.measurement_options;

COMMIT;

-- When you are happy everything is fine you can remove the backup copy:
--   DROP TABLE IF EXISTS public.backup_20261206_store_settings;
