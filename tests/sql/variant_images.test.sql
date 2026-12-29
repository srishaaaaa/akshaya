-- Database tests for a photo on each variant (2026-12-16_variant_images.sql).
-- Run against a SCRATCH database with all inventory migrations applied (never production):
--   psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/variant_images.test.sql
-- Runs in one transaction that is rolled back at the end.

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.check(cond BOOLEAN, msg TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'TEST FAILED: %', msg; END IF;
  RAISE NOTICE 'ok - %', msg;
END $$;

DO $$
DECLARE
  v_pack UUID;
  v_loose UUID;
  v_ids UUID[];
  v_item UUID;
  v_failed BOOLEAN;
BEGIN
  -- Packaged: three sizes, three different photos.
  INSERT INTO products (name, item_type) VALUES ('Image Test Peeled Garlic', 'product') RETURNING id INTO v_pack;
  PERFORM rnr_save_stock_items(v_pack, '[
    {"sell_type":"PACKAGED","unit":"kg","pack_size":1,"pack_type":"packet","selling_price":700,"opening_qty":5,"sort_order":1,"image_url":"https://x.test/a.jpg"},
    {"sell_type":"PACKAGED","unit":"kg","pack_size":2,"pack_type":"packet","selling_price":1300,"opening_qty":5,"sort_order":2,"image_url":"https://x.test/b.jpg"},
    {"sell_type":"PACKAGED","unit":"kg","pack_size":3,"pack_type":"packet","selling_price":1800,"opening_qty":5,"sort_order":3}
  ]'::jsonb, 'test');
  PERFORM pg_temp.check(
    (SELECT array_agg(COALESCE(image_url, '-') ORDER BY sort_order) FROM product_stock_items WHERE product_id = v_pack)
      = ARRAY['https://x.test/a.jpg', 'https://x.test/b.jpg', '-'],
    'each package size keeps its own photo (and none where none was given)');

  SELECT array_agg(id ORDER BY sort_order) INTO v_ids FROM product_stock_items WHERE product_id = v_pack;
  -- Edit: replace size 2, add one to size 3, size 1 sent without image_url (older app) keeps its photo.
  PERFORM rnr_save_stock_items(v_pack, jsonb_build_array(
    jsonb_build_object('id', v_ids[1], 'sell_type','PACKAGED','unit','kg','pack_size',1,'pack_type','packet','selling_price',700,'sort_order',1),
    jsonb_build_object('id', v_ids[2], 'sell_type','PACKAGED','unit','kg','pack_size',2,'pack_type','packet','selling_price',1300,'sort_order',2,'image_url','https://x.test/b2.jpg'),
    jsonb_build_object('id', v_ids[3], 'sell_type','PACKAGED','unit','kg','pack_size',3,'pack_type','packet','selling_price',1800,'sort_order',3,'image_url','https://x.test/c.jpg')
  ), 'test');
  PERFORM pg_temp.check(
    (SELECT array_agg(image_url ORDER BY sort_order) FROM product_stock_items WHERE product_id = v_pack)
      = ARRAY['https://x.test/a.jpg', 'https://x.test/b2.jpg', 'https://x.test/c.jpg'],
    'replacing one photo leaves the others; a save without image_url keeps the photo');

  -- Remove: an empty / null image_url clears only that size.
  PERFORM rnr_save_stock_items(v_pack, jsonb_build_array(
    jsonb_build_object('id', v_ids[1], 'sell_type','PACKAGED','unit','kg','pack_size',1,'pack_type','packet','selling_price',700,'sort_order',1,'image_url',NULL),
    jsonb_build_object('id', v_ids[2], 'sell_type','PACKAGED','unit','kg','pack_size',2,'pack_type','packet','selling_price',1300,'sort_order',2,'image_url','https://x.test/b2.jpg'),
    jsonb_build_object('id', v_ids[3], 'sell_type','PACKAGED','unit','kg','pack_size',3,'pack_type','packet','selling_price',1800,'sort_order',3,'image_url','https://x.test/c.jpg')
  ), 'test');
  PERFORM pg_temp.check(
    (SELECT array_agg(COALESCE(image_url, '-') ORDER BY sort_order) FROM product_stock_items WHERE product_id = v_pack)
      = ARRAY['-', 'https://x.test/b2.jpg', 'https://x.test/c.jpg'],
    'removing one photo clears only that size');
  PERFORM pg_temp.check((SELECT sum(stock_qty) FROM product_stock_items WHERE product_id = v_pack) = 15, 'photo edits never touch stock');

  -- Loose: three fixed quantities, three photos.
  INSERT INTO products (name, item_type) VALUES ('Image Test Powder', 'product') RETURNING id INTO v_loose;
  PERFORM rnr_save_stock_items(v_loose, '[{"sell_type":"LOOSE","unit":"g","opening_qty":5000000,"selling_price":0.8,"pricing_mode":"FIXED",
    "price_tiers":[{"qty_base":100000,"price":80,"image_url":"https://x.test/100.jpg"},
                   {"qty_base":200000,"price":150,"image_url":"https://x.test/200.jpg"},
                   {"qty_base":500000,"price":350,"image_url":"https://x.test/500.jpg"}]}]'::jsonb, 'test');
  SELECT id INTO v_item FROM product_stock_items WHERE product_id = v_loose;
  PERFORM pg_temp.check(
    (SELECT array_agg(image_url ORDER BY qty_base) FROM product_price_tiers WHERE stock_item_id = v_item AND is_active)
      = ARRAY['https://x.test/100.jpg', 'https://x.test/200.jpg', 'https://x.test/500.jpg'],
    'each loose quantity keeps its own photo');

  -- Edit: replace the 200 g photo, remove the 500 g photo, 100 g untouched.
  PERFORM rnr_save_stock_items(v_loose, jsonb_build_array(jsonb_build_object('id', v_item, 'sell_type','LOOSE','unit','g','selling_price',0.8,'pricing_mode','FIXED',
    'price_tiers', '[{"qty_base":100000,"price":80,"image_url":"https://x.test/100.jpg"},
                     {"qty_base":200000,"price":150,"image_url":"https://x.test/200b.jpg"},
                     {"qty_base":500000,"price":350,"image_url":""}]'::jsonb)), 'test');
  PERFORM pg_temp.check(
    (SELECT array_agg(COALESCE(image_url, '-') ORDER BY qty_base) FROM product_price_tiers WHERE stock_item_id = v_item AND is_active)
      = ARRAY['https://x.test/100.jpg', 'https://x.test/200b.jpg', '-'],
    'loose photo replace / remove only changes that quantity');
  PERFORM pg_temp.check(
    (SELECT array_agg(price ORDER BY qty_base) FROM product_price_tiers WHERE stock_item_id = v_item AND is_active) = ARRAY[80, 150, 350]::NUMERIC[],
    'loose prices unchanged by photo edits');

  -- Picture data is never stored in a column, only a link.
  v_failed := false;
  BEGIN
    UPDATE product_stock_items SET image_url = 'data:image/png;base64,AAAA' WHERE id = v_ids[1];
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  PERFORM pg_temp.check(v_failed, 'base64 picture data refused in product_stock_items.image_url');
  v_failed := false;
  BEGIN
    UPDATE product_price_tiers SET image_url = 'data:image/png;base64,AAAA' WHERE stock_item_id = v_item;
  EXCEPTION WHEN check_violation THEN v_failed := true;
  END;
  PERFORM pg_temp.check(v_failed, 'base64 picture data refused in product_price_tiers.image_url');

  PERFORM pg_temp.check(
    (SELECT file_size_limit = 5242880 AND allowed_mime_types @> ARRAY['image/jpeg', 'image/png', 'image/webp'] AND cardinality(allowed_mime_types) = 3
     FROM storage.buckets WHERE id = 'product-images'),
    'product-images bucket: 5 MB, JPG / PNG / WEBP only');
END $$;

ROLLBACK;
