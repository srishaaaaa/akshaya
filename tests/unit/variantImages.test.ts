// Unit tests for variant photo rules (lib/imageRules.ts) and photo links in fixed loose prices.
// Run: npm run test:unit   (Node 22+, no extra packages)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_IMAGE_BYTES, validateImageFile, imageTypeOf } from '../../lib/imageRules.ts';
import { priceRowsToTiers } from '../../lib/inventory.ts';

test('JPG, JPEG, PNG and WEBP up to 5 MB are accepted', () => {
  assert.equal(validateImageFile({ name: 'a.jpg', type: 'image/jpeg', size: 1000 }), null);
  assert.equal(validateImageFile({ name: 'a.JPEG', type: 'image/jpeg', size: 1000 }), null);
  assert.equal(validateImageFile({ name: 'a.png', type: 'image/png', size: 1000 }), null);
  assert.equal(validateImageFile({ name: 'a.webp', type: 'image/webp', size: MAX_IMAGE_BYTES }), null);
});

test('files over 5 MB are refused with the size', () => {
  const msg = validateImageFile({ name: 'big.jpg', type: 'image/jpeg', size: MAX_IMAGE_BYTES + 1 });
  assert.match(String(msg), /5\.1 MB.*limit is 5 MB/);
});

test('other formats are refused', () => {
  assert.match(String(validateImageFile({ name: 'a.gif', type: 'image/gif', size: 10 })), /\.GIF is not supported/);
  assert.match(String(validateImageFile({ name: 'a.pdf', type: 'application/pdf', size: 10 })), /not supported/);
  assert.match(String(validateImageFile({ name: 'a.svg', type: 'image/svg+xml', size: 10 })), /not supported/);
  // A renamed file is judged by its real type, not its name.
  assert.match(String(validateImageFile({ name: 'fake.png', type: 'image/gif', size: 10 })), /not supported/);
});

test('a file with no type (some phones) is judged by its extension', () => {
  assert.equal(imageTypeOf({ name: 'photo.webp', type: '' }), 'image/webp');
  assert.equal(imageTypeOf({ name: 'photo.heic', type: '' }), null);
});

test('each fixed loose quantity carries its own photo link', () => {
  const r = priceRowsToTiers(
    [
      { qty: '200', price: '150', imageUrl: 'https://x/200.jpg' },
      { qty: '100', price: '80', imageUrl: null },
      { qty: '500', price: '350', imageUrl: 'https://x/500.jpg' },
    ],
    'g',
  );
  assert.deepEqual(r.tiers, [
    { qty_base: 100000, price: 80, image_url: null },
    { qty_base: 200000, price: 150, image_url: 'https://x/200.jpg' },
    { qty_base: 500000, price: 350, image_url: 'https://x/500.jpg' },
  ]);
  // Rows without a photo field (older callers) send no image_url, so saved photos are kept.
  assert.deepEqual(priceRowsToTiers([{ qty: '1', price: '700' }], 'kg').tiers, [{ qty_base: 1000000, price: 700 }]);
});
