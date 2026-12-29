// Which photo files the product form accepts: JPG / JPEG / PNG / WEBP, at most 5 MB each.
// No imports, so the unit tests can load it directly.

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

const TYPE_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const EXT_BY_TYPE: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name || '')?.[1] || '').toLowerCase();
const mb = (bytes: number) => (Math.ceil((bytes / (1024 * 1024)) * 10) / 10).toFixed(1); // rounded up: 5.01 MB reads 5.1

/** The file's real image type, or null when it is not a JPG / JPEG / PNG / WEBP. */
export function imageTypeOf(file: { name: string; type: string }): string | null {
  const type = (file.type || '').toLowerCase();
  if (type) return EXT_BY_TYPE[type] ? type : null;
  return TYPE_BY_EXT[extOf(file.name)] || null; // some phones send no type: go by the extension
}

/** A message for the admin when the file cannot be used, otherwise null. */
export function validateImageFile(file: { name: string; type: string; size: number }): string | null {
  if (!imageTypeOf(file)) {
    const ext = extOf(file.name);
    return `${ext ? `.${ext.toUpperCase()}` : 'This file'} is not supported. Use a JPG, JPEG, PNG or WEBP image.`;
  }
  if (file.size > MAX_IMAGE_BYTES) return `This image is ${mb(file.size)} MB. The limit is 5 MB per image.`;
  if (file.size <= 0) return 'This image file is empty.';
  return null;
}
