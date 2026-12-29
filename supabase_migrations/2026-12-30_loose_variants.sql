-- =============================================================================
-- AKSHAYA PRODUCTS: loose variants
-- A product can have several loose (weighed) variants, e.g. Peeled Garlic - Big / Medium / Small,
-- each with its own price and stock. Two active loose variants of one product cannot share a name.
-- Safe to run again.
-- =============================================================================
DROP INDEX IF EXISTS public.uq_psi_one_loose;
CREATE UNIQUE INDEX IF NOT EXISTS uq_psi_loose_variant_name
  ON public.product_stock_items (product_id, lower(COALESCE(label, '')))
  WHERE sell_type = 'LOOSE' AND is_active;
