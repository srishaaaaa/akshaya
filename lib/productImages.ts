// Photos of product variants (each package size / each loose quantity has its own).
// The picture is stored in the Supabase Storage bucket "product-images"; the database
// keeps only its public link (product_stock_items.image_url / product_price_tiers.image_url).
// The bucket itself refuses files over 5 MB and anything but JPG / PNG / WEBP
// (supabase_migrations/2026-12-16_variant_images.sql), so these checks are the friendly
// first line, not the only one.
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import type { ProductVariant, StockItemInput } from '@/lib/types';

export const PRODUCT_IMAGE_BUCKET = 'product-images';
export { MAX_IMAGE_BYTES, IMAGE_ACCEPT, imageTypeOf, validateImageFile } from './imageRules';
import { compressProductImage } from './imageCompress';
import { EXT_BY_TYPE, imageTypeOf, validateImageFile } from './imageRules';

// Uploads still running: the product form waits for them before saving.
let inFlight = 0;
export const uploadsInFlight = () => inFlight;

// Files uploaded while the form is open and not saved yet; removed again on Cancel.
const unsaved = new Set<string>();

const storagePathOf = (url: string): string | null => {
  const marker = `/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/`;
  const i = url.indexOf(marker);
  return i >= 0 ? decodeURIComponent(url.slice(i + marker.length).split('?')[0]) : null;
};

const friendlyUploadError = (err: unknown): string => {
  const e = err as { message?: string; statusCode?: string | number; status?: number } | null;
  const msg = String(e?.message || err || '');
  const code = String(e?.statusCode ?? e?.status ?? '');
  if (code === '413' || /maximum allowed size|too large|payload/i.test(msg)) return 'The photo is still too large after shrinking (over 200 KB). Try a smaller or simpler photo.';
  if (/mime|content type|invalid_mime/i.test(msg) || code === '415') return 'Only JPG, JPEG, PNG or WEBP images can be uploaded.';
  if (/bucket not found/i.test(msg) || code === '404')
    return 'Photo storage is not set up yet. Run supabase_migrations/2026-12-16_variant_images.sql in Supabase, then try again.';
  if (/failed to fetch|network/i.test(msg)) return 'Upload failed: no connection. Check the internet and try again.';
  return `Upload failed: ${msg || 'please try again.'}`;
};

/**
 * Makes one photo small (5 KB target, see imageCompress.ts), uploads it and returns its public link.
 * `notice` says so when the photo could not get down to the target without spoiling it.
 * Every upload gets a new file name, so nothing is overwritten.
 */
export async function uploadProductImage(file: File): Promise<{ url: string; notice: string | null }> {
  const problem = validateImageFile(file);
  if (problem) throw new Error(problem);
  if (!isSupabaseConfigured) throw new Error('Database is not connected.');
  const now = new Date();
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  inFlight += 1; // from here on: Save also waits for the photo to be made small
  try {
    const { blob, reachedTarget } = await compressProductImage(file);
    const type = blob === file ? (imageTypeOf(file) as string) : blob.type;
    const path = `variants/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${rand}.${EXT_BY_TYPE[type]}`;
    let result: Awaited<ReturnType<ReturnType<typeof supabase.storage.from>['upload']>>;
    try {
      result = await supabase.storage.from(PRODUCT_IMAGE_BUCKET).upload(path, blob, {
        contentType: type,
        cacheControl: '31536000',
        upsert: false,
      });
    } catch (err) {
      throw new Error(friendlyUploadError(err));
    }
    if (result.error) throw new Error(friendlyUploadError(result.error));
    const url = supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
    unsaved.add(url);
    const notice = reachedTarget
      ? null
      : `Photo saved at ${(blob.size / 1000).toFixed(1)} KB. This one has too much detail to reach 5 KB and stay clear.`;
    return { url, notice };
  } finally {
    inFlight -= 1;
  }
}

/** Best effort: removes photo files nothing points to any more. Never throws. */
export async function deleteProductImages(urls: Iterable<string>): Promise<void> {
  const paths = Array.from(new Set(Array.from(urls).map(storagePathOf).filter((p): p is string => Boolean(p))));
  if (!paths.length || !isSupabaseConfigured) return;
  try {
    await supabase.storage.from(PRODUCT_IMAGE_BUCKET).remove(paths);
  } catch {
    /* an orphaned file only costs storage */
  }
}

/** Every photo link a product's saved variants use. */
export function imageUrlsOfVariants(variants: ProductVariant[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const v of variants || []) {
    if (v.imageUrl) out.add(v.imageUrl);
    for (const t of v.priceTiers || []) if (t.imageUrl) out.add(t.imageUrl);
  }
  return out;
}

/** Every photo link in what the form is about to save. */
export function imageUrlsOfItems(items: StockItemInput[]): Set<string> {
  const out = new Set<string>();
  for (const i of items) {
    if (i.image_url) out.add(i.image_url);
    for (const t of i.price_tiers || []) if (t.image_url) out.add(t.image_url);
  }
  return out;
}

/** After a successful save: drop replaced / removed photos and uploads that were not kept. */
export function cleanUpAfterSave(before: Set<string>, after: Set<string>): void {
  const gone = [...before, ...unsaved].filter((u) => !after.has(u));
  unsaved.clear();
  void deleteProductImages(gone);
}

/** The form was closed without saving: remove the photos uploaded meanwhile. */
export function discardUnsavedUploads(): void {
  const list = [...unsaved];
  unsaved.clear();
  void deleteProductImages(list);
}
