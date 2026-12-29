-- Less data out of the database (egress) on every refresh.
--
-- The app used to download every bill again after each sale. Now it downloads them once,
-- then asks only for bills changed since its last look ("orders.updated_at"), plus the ids
-- of bills deleted since then ("deleted_rows"). Safe to run again.

-- 1. Every change to a bill moves its updated_at forward.
CREATE OR REPLACE FUNCTION public.akshaya_touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END;
$$;

UPDATE public.orders SET updated_at = COALESCE(updated_at, created_at, now()) WHERE updated_at IS NULL;

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.akshaya_touch_updated_at();

CREATE INDEX IF NOT EXISTS idx_orders_updated_at ON public.orders (updated_at);

-- 2. A deleted bill leaves its id here, so other screens can drop it without reloading everything.
CREATE TABLE IF NOT EXISTS public.deleted_rows (
  id          BIGSERIAL PRIMARY KEY,
  table_name  TEXT NOT NULL,
  row_id      TEXT NOT NULL,
  deleted_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_deleted_rows_lookup ON public.deleted_rows (table_name, deleted_at);
ALTER TABLE public.deleted_rows ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deleted_rows_read ON public.deleted_rows;
CREATE POLICY deleted_rows_read ON public.deleted_rows FOR SELECT USING (true);
GRANT SELECT ON public.deleted_rows TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.akshaya_log_delete()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.deleted_rows (table_name, row_id) VALUES (TG_TABLE_NAME, OLD.id::TEXT);
  -- Keeps the log small: a screen older than this reloads everything anyway.
  DELETE FROM public.deleted_rows WHERE deleted_at < now() - INTERVAL '30 days';
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_log_delete ON public.orders;
CREATE TRIGGER trg_orders_log_delete
  AFTER DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.akshaya_log_delete();

-- The log only needs to cover the time a screen stays open: keep 30 days.
DELETE FROM public.deleted_rows WHERE deleted_at < now() - INTERVAL '30 days';

-- 3. Photo storage: product photos are shrunk to a few KB before upload, so 200 KB a file is
--    plenty. Only JPG / PNG / WEBP pictures are accepted: no PDF (or any other file) can be stored.
UPDATE storage.buckets
   SET file_size_limit = 204800,
       allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
 WHERE id = 'product-images';
