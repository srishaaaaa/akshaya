import test from 'node:test';
import assert from 'node:assert/strict';
import { TARGET_IMAGE_BYTES, fitToTarget } from '../../lib/imageCompress.ts';

// A stand-in encoder: bytes grow with the area and the quality, like a real one.
const encoder = (detail: number) => async (w: number, h: number, q: number) =>
  ({ size: Math.round(w * h * q * detail) }) as Blob;

test('the result is within 5 KB and keeps the shape of the photo', async () => {
  for (const [w, h] of [[4000, 3000], [3000, 4000], [1200, 1200], [2000, 500]]) {
    const r = await fitToTarget(w, h, encoder(0.2));
    assert.ok(r.reachedTarget && r.blob.size <= TARGET_IMAGE_BYTES);
    assert.ok(Math.abs(r.width / r.height - w / h) < 0.05 * (w / h));
  }
});

test('a simple photo stays larger than a detailed one', async () => {
  const simple = await fitToTarget(2000, 2000, encoder(0.03));
  const detailed = await fitToTarget(2000, 2000, encoder(0.25));
  assert.equal(simple.width, 320);
  assert.ok(detailed.width < simple.width);
  assert.ok(detailed.quality >= 0.6);
});

test('a small photo is never enlarged', async () => {
  const r = await fitToTarget(120, 90, encoder(0.1));
  assert.deepEqual([r.width, r.height], [120, 90]);
});

test('when 5 KB is out of reach the best acceptable version is returned and reported', async () => {
  const r = await fitToTarget(2000, 2000, encoder(2));
  assert.equal(r.reachedTarget, false);
  assert.equal(r.quality, 0.35);
  assert.equal(r.width, 160);
});
