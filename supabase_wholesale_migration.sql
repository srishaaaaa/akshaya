-- ============================================================
-- AKSHAYA PRODUCTS - WHOLESALE POS, KG WEIGHTS, CUSTOMER RATES
-- Run once in the Supabase SQL Editor. Safe to run more than once.
-- ============================================================

-- 1. Wholesale rate per product (blank = use the retail rate)
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS wholesale_price NUMERIC(12,2);

-- 2. Retail / Wholesale counter on every bill + the buyer's GST number
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS sale_channel TEXT NOT NULL DEFAULT 'retail';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS party_gst_no TEXT;
UPDATE public.orders SET sale_channel = 'wholesale' WHERE invoice_no ILIKE 'WS-%' AND sale_channel <> 'wholesale';
CREATE INDEX IF NOT EXISTS orders_sale_channel_idx ON public.orders (sale_channel);

-- 3. Weights in kg with grams (3 decimals) instead of whole numbers
ALTER TABLE public.products       ALTER COLUMN stock_quantity TYPE NUMERIC(12,3);
ALTER TABLE public.products       ALTER COLUMN stock          TYPE NUMERIC(12,3);
ALTER TABLE public.order_items    ALTER COLUMN quantity       TYPE NUMERIC(12,3);
ALTER TABLE public.inventory_logs ALTER COLUMN old_quantity   TYPE NUMERIC(12,3);
ALTER TABLE public.inventory_logs ALTER COLUMN new_quantity   TYPE NUMERIC(12,3);
ALTER TABLE public.inventory_logs ALTER COLUMN adjustment     TYPE NUMERIC(12,3);
ALTER TABLE public.inventory      ALTER COLUMN quantity       TYPE NUMERIC(12,3);

-- 4. Customer-wise rates: a special rate for one customer on one product,
--    kept separately for the Retail and Wholesale counters.
CREATE TABLE IF NOT EXISTS public.customer_rates (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_channel  TEXT NOT NULL DEFAULT 'retail',   -- 'retail' | 'wholesale'
  phone         TEXT NOT NULL,                     -- last 10 digits
  customer_name TEXT,
  product_id    TEXT NOT NULL,
  rate          NUMERIC(12,2) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (sale_channel, phone, product_id)
);

GRANT ALL ON public.customer_rates TO anon, authenticated;
ALTER TABLE public.customer_rates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all" ON public.customer_rates;
CREATE POLICY "Allow all" ON public.customer_rates FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- 5. Everything except inventory is kept per counter: expenses and coupons too.
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS sale_channel TEXT NOT NULL DEFAULT 'retail';
ALTER TABLE public.coupons  ADD COLUMN IF NOT EXISTS sale_channel TEXT NOT NULL DEFAULT 'retail';

-- Birthday offers are kept separately for the Retail and Wholesale counters.
ALTER TABLE public.birthday_offers ADD COLUMN IF NOT EXISTS sale_channel TEXT NOT NULL DEFAULT 'retail';
