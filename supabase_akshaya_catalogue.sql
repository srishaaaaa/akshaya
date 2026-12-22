-- ============================================================
-- AKSHAYA PRODUCTS - shop profile + product catalogue
-- Run once in the Supabase SQL Editor of an EXISTING project.
-- Safe to run more than once (it updates the profile, and only
-- adds products/categories that are not there yet).
-- ============================================================

UPDATE public.store_settings SET
  name          = 'Akshaya Products',
  owner_name    = 'Gouthaman R S',
  business_type = 'Suppliers of Garlic',
  phone         = '90032 81076',
  shop_contact  = '80720 19838',
  email         = 'akshayaproducts14@gmail.com',
  address       = '20/50, Kutty Street, Conron Smith Nagar, Purasaiwakkam, Chennai - 600086',
  instagram_id  = 'akshayaproducts',
  logo_url      = '/logo.png',
  card_color    = '#002A9A'
WHERE id = 1;

INSERT INTO public.categories (name_en, sort_order) VALUES
  ('Garlic', 10), ('Onion', 20)
ON CONFLICT (name_en) DO NOTHING;

INSERT INTO public.products
  (sku, name, category, price, offer_price, purchase_price, gst_percent, unit, unit_label,
   stock_quantity, stock, low_stock_alert, item_type, description, show_in_billing, is_active)
VALUES
  ('AP-PG',  'Peeled Garlic',                       'Garlic', 160, 160, 0, 0, 'Kg', 'per kg', 0, 0, 5, 'product', 'Peeled garlic, per kg', true, true),
  ('AP-LGC', 'Loose Garlic Clove (Splitted Garlic)', 'Garlic', 130, 130, 0, 0, 'Kg', 'per kg', 0, 0, 5, 'product', 'Loose / splitted garlic cloves, per kg', true, true),
  ('AP-WG',  'Whole Garlic',                        'Garlic', 110, 110, 0, 0, 'Kg', 'per kg', 0, 0, 5, 'product', 'Whole garlic, per kg', true, true),
  ('AP-PSO', 'Peeled Small Onion',                  'Onion',  140, 140, 0, 0, 'Kg', 'per kg', 0, 0, 5, 'product', 'Peeled small onion, per kg', true, true),
  ('AP-WSO', 'Whole Small Onion',                   'Onion',  110, 110, 0, 0, 'Kg', 'per kg', 0, 0, 5, 'product', 'Whole small onion, per kg', true, true)
ON CONFLICT (sku) DO NOTHING;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS wholesale_price NUMERIC(12,2);

-- Sample wholesale rates per kg (edit any time in Inventory).
UPDATE public.products SET wholesale_price = v.rate
FROM (VALUES
  ('AP-PG',  145),
  ('AP-LGC', 118),
  ('AP-WG',   98),
  ('AP-PSO', 126),
  ('AP-WSO',  96)
) AS v(sku, rate)
WHERE public.products.sku = v.sku AND public.products.wholesale_price IS NULL;

-- GPay number = proprietor's phone number
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS gpay_number TEXT;
UPDATE public.store_settings SET gpay_number = '90032 81076' WHERE id = 1 AND COALESCE(gpay_number, '') = '';
