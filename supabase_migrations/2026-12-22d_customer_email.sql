-- ============================================================================
-- AKSHAYA PRODUCTS - CUSTOMER EMAIL
-- 2026-12-22
--
-- Run once in Supabase -> SQL Editor -> New query -> paste -> Run.
-- Safe to run again. It only adds one empty column for the Email box in
-- Billing -> Customer Details. No saved data is changed or deleted.
-- ============================================================================
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS email TEXT;

NOTIFY pgrst, 'reload schema';
