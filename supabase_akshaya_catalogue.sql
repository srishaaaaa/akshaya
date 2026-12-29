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

-- Products copied from the old app came over as "pieces" (one pack = 1 kg).
-- Turn that option into Loose per kg: N pieces -> N kg (stored as mg).
UPDATE public.product_stock_items s
SET sell_type = 'LOOSE',
    unit = 'kg',
    pack_size = NULL,
    pack_type = NULL,
    barcode = NULL,
    stock_qty = s.stock_qty * 1000000,
    low_stock_qty = s.low_stock_qty * 1000000,
    pricing_mode = 'PER_UNIT'
FROM public.products p
WHERE p.id = s.product_id
  AND p.sku IN ('AP-PG', 'AP-LGC', 'AP-WG', 'AP-PSO', 'AP-WSO')
  AND s.is_active
  AND s.sell_type = 'PACKAGED'
  AND s.unit = 'piece'
  AND NOT EXISTS (
    SELECT 1 FROM public.product_stock_items l
    WHERE l.product_id = p.id AND l.sell_type = 'LOOSE' AND l.is_active
  );

-- Products with no selling option yet get one Loose (per kg) option, priced from the product.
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
