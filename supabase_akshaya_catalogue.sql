-- =============================================================================
-- AKSHAYA PRODUCTS: garlic & small onion catalogue (single panel, one price list)
-- Run AFTER supabase_NEW_PROJECT_SETUP.sql. Safe to run again: nothing is duplicated.
--
-- Every product is sold Loose, per kg. Stock of a Loose option is kept in mg
-- (1 kg = 1,000,000 mg). Fresh garlic & onion: HSN 0703, GST nil (0%).
-- =============================================================================

INSERT INTO public.categories (name_en)
SELECT c FROM (VALUES ('Garlic'), ('Onion')) v(c)
WHERE NOT EXISTS (SELECT 1 FROM public.categories x WHERE lower(x.name_en) = lower(v.c));

WITH catalogue(sku, name, category, price_per_kg, opening_kg) AS (
  VALUES
    ('AP-PG',  'Peeled Garlic',                        'Garlic', 160.00, 100),
    ('AP-LGC', 'Loose Garlic Clove (Splitted Garlic)', 'Garlic', 130.00, 100),
    ('AP-WG',  'Whole Garlic',                         'Garlic', 110.00, 100),
    ('AP-PSO', 'Peeled Small Onion',                   'Onion',  140.00, 100),
    ('AP-WSO', 'Whole Small Onion',                    'Onion',  110.00, 100)
)
INSERT INTO public.products (sku, name, category, price, item_type, unit, unit_label, hsn_code, gst_rate, gst_mode, show_in_billing, is_active)
SELECT sku, name, category, price_per_kg, 'product', 'kg', 'kg', '0703', 0, 'inclusive', true, true
FROM catalogue
ON CONFLICT (sku) DO UPDATE
  SET name = EXCLUDED.name,
      category = EXCLUDED.category,
      hsn_code = COALESCE(public.products.hsn_code, EXCLUDED.hsn_code),
      gst_rate = COALESCE(public.products.gst_rate, EXCLUDED.gst_rate),
      gst_mode = COALESCE(public.products.gst_mode, EXCLUDED.gst_mode);

-- One Loose (per kg) selling option per product, priced from the product.
WITH catalogue(sku, opening_kg) AS (
  VALUES ('AP-PG', 100), ('AP-LGC', 100), ('AP-WG', 100), ('AP-PSO', 100), ('AP-WSO', 100)
)
INSERT INTO public.product_stock_items (product_id, sell_type, unit, stock_qty, low_stock_qty, cost_price, selling_price, pricing_mode, show_in_billing, is_active)
SELECT p.id, 'LOOSE', 'kg',
       COALESCE(NULLIF(p.stock_quantity, 0), c.opening_kg) * 1000000,
       5 * 1000000,
       COALESCE(p.purchase_price, 0),
       p.price,
       'PER_UNIT', true, true
FROM catalogue c
JOIN public.products p ON p.sku = c.sku
WHERE NOT EXISTS (
  SELECT 1 FROM public.product_stock_items s
  WHERE s.product_id = p.id AND s.sell_type = 'LOOSE' AND s.is_active
);
