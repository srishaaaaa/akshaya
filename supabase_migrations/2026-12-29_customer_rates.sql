-- ============================================================================
-- AKSHAYA PRODUCTS - CUSTOMER-WISE (SPECIAL) RATES
-- 2026-12-29   Run once in Supabase -> SQL Editor. Safe to run again. Additive only.
--
-- One row per customer (last 10 digits of the mobile number) and product / selling option.
-- When that customer is billed, this rate replaces the list rate.
-- product_id holds the selling option id (product_stock_items.id) or, for a product
-- without selling options, the product id.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.customer_rates (
  id            BIGSERIAL PRIMARY KEY,
  sale_channel  TEXT NOT NULL DEFAULT 'retail',
  phone         TEXT NOT NULL,
  customer_name TEXT,
  product_id    TEXT NOT NULL,
  rate          NUMERIC(12,2) NOT NULL CHECK (rate >= 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (sale_channel, phone, product_id)
);
ALTER TABLE public.customer_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all customer rates" ON public.customer_rates;
CREATE POLICY "Allow all customer rates" ON public.customer_rates FOR ALL USING (true) WITH CHECK (true);
CREATE INDEX IF NOT EXISTS idx_customer_rates_phone ON public.customer_rates (phone);

-- Anniversaries: a second occasion date on the customer profile.
ALTER TABLE public.customer_profiles ADD COLUMN IF NOT EXISTS anniversary_date DATE;
