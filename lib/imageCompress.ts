// Makes a product photo small before it is uploaded: at most 5 KB, in the browser.
// Photos are shown at 36 to 44 px, so 160 px or more on the long side stays sharp on phones too.

/** 5,000 bytes, so a file is "5 KB or less" whether a KB is counted as 1,000 or 1,024 bytes. */
export const TARGET_IMAGE_BYTES = 5000;

/** Long side in px, largest first. Never larger than the photo itself. */
const SIDES = [320, 256, 224, 192, 160];
const GOOD_QUALITY = 0.6; // below this a smaller picture looks better than a larger one
const BEST_QUALITY = 0.92;
const FLOOR_QUALITY = 0.35; // below this the product is hard to recognise
const SEARCH_STEPS = 4;

export type EncodedImage = { blob: Blob; width: number; height: number; quality: number; reachedTarget: boolean };
type Encode = (width: number, height: number, quality: number) => Promise<Blob>;

/**
 * Finds the largest picture that still looks good within the target. Width and height always shrink
 * together. When even the smallest size at the lowest usable quality is over the target, that version
 * is returned with reachedTarget = false instead of damaging the picture further.
 */
export async function fitToTarget(srcWidth: number, srcHeight: number, encode: Encode, target = TARGET_IMAGE_BYTES): Promise<EncodedImage> {
  const long = Math.max(srcWidth, srcHeight);
  const sides = [...new Set(SIDES.map((s) => Math.min(s, long)))];
  const sizeAt = (side: number) => ({
    width: Math.max(1, Math.round((srcWidth * side) / long)),
    height: Math.max(1, Math.round((srcHeight * side) / long)),
  });
  // Highest quality in [from, to] that fits; "from" is known to fit.
  const refine = async (size: { width: number; height: number }, first: Blob, from: number, to: number): Promise<EncodedImage> => {
    let best = { blob: first, quality: from };
    let low = from;
    let high = to;
    for (let i = 0; i < SEARCH_STEPS; i += 1) {
      const quality = (low + high) / 2;
      const blob = await encode(size.width, size.height, quality);
      if (blob.size <= target) {
        best = { blob, quality };
        low = quality;
      } else high = quality;
    }
    return { ...size, ...best, reachedTarget: true };
  };

  for (const side of sides) {
    const size = sizeAt(side);
    const blob = await encode(size.width, size.height, GOOD_QUALITY);
    if (blob.size <= target) return refine(size, blob, GOOD_QUALITY, BEST_QUALITY);
  }
  const size = sizeAt(sides[sides.length - 1]);
  const blob = await encode(size.width, size.height, FLOOR_QUALITY);
  if (blob.size <= target) return refine(size, blob, FLOOR_QUALITY, GOOD_QUALITY);
  return { ...size, blob, quality: FLOOR_QUALITY, reachedTarget: false };
}

/** Opens the picture the way it is displayed (a phone photo's rotation is applied). */
async function openImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty');
    return img;
  } catch {
    throw new Error('This image could not be opened. Please choose another photo.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function drawTo(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not prepare the photo. Please try another browser.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

/** Halves step by step, which keeps small print on a packet clearer than one big jump. */
function scaled(img: HTMLImageElement, width: number, height: number): HTMLCanvasElement {
  let source: CanvasImageSource = img;
  let w = img.naturalWidth;
  let h = img.naturalHeight;
  while (w / 2 > width && h / 2 > height) {
    w = Math.round(w / 2);
    h = Math.round(h / 2);
    source = drawTo(source, w, h);
  }
  return drawTo(source, width, height);
}

/** JPEG has no transparency: put the picture on white instead of the black it would get. */
function onWhite(picture: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return picture;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(picture, 0, 0);
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * The photo to upload: WEBP, or JPG in browsers that cannot write WEBP (Safari / iPhone).
 * A photo already within the target is kept exactly as it is.
 */
export async function compressProductImage(file: File): Promise<{ blob: Blob; reachedTarget: boolean }> {
  const img = await openImage(file); // also refuses a damaged file
  if (file.size <= TARGET_IMAGE_BYTES) return { blob: file, reachedTarget: true };

  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const type = (await toBlob(probe, 'image/webp', 0.8))?.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

  let current: HTMLCanvasElement | null = null;
  const result = await fitToTarget(img.naturalWidth, img.naturalHeight, async (width, height, quality) => {
    if (!current || current.width !== width || current.height !== height) {
      current = scaled(img, width, height);
      if (type === 'image/jpeg') current = onWhite(current);
    }
    const blob = await toBlob(current, type, quality);
    if (!blob || blob.type !== type) throw new Error('This browser could not prepare the photo. Please try another browser.');
    return blob;
  });
  if (!result.reachedTarget && file.size <= result.blob.size) return { blob: file, reachedTarget: false };
  return { blob: result.blob, reachedTarget: result.reachedTarget };
}
