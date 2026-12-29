import test from 'node:test';
import assert from 'node:assert/strict';
import { hasFixedSizes, looseSizesIn, optionPriceIn, scanSaleTypes, stockPriceIn } from '../../lib/salePrices.ts';
import { itemLabel } from '../../lib/inventory.ts';
import type { ProductVariant } from '../../lib/types.ts';

const KG = 1_000_000;
const loose = {
  id: 'l', name: 'Loose', price: 1000, cost: 0, stock: 69, sellType: 'LOOSE', unit: 'kg', pricingMode: 'FIXED',
  priceTiers: [{ id: 'a', qtyBase: 2 * KG, price: 2000 }, { id: 'b', qtyBase: KG, price: 1000 }],
  wholesaleTiers: [{ id: 'c', qtyBase: KG, price: 850 }, { id: 'd', qtyBase: 10 * KG, price: 8000 }],
} as ProductVariant;

test('loose sizes: each selling type lists exactly its own sizes and prices', () => {
  assert.equal(hasFixedSizes(loose), true);
  assert.deepEqual(looseSizesIn(loose, 'RETAIL').map((t) => [t.qtyBase / KG, t.price]), [[1, 1000], [2, 2000]]);
  assert.deepEqual(looseSizesIn(loose, 'WHOLESALE').map((t) => [t.qtyBase / KG, t.price]), [[1, 850], [10, 8000]]);
});

test('pack prices: a missing wholesale price is null, never the retail one', () => {
  assert.equal(optionPriceIn({ price: 100, wholesalePrice: null }, 'WHOLESALE'), null);
  assert.equal(optionPriceIn({ price: 100, wholesalePrice: 85 }, 'WHOLESALE'), 85);
  assert.equal(optionPriceIn({ price: 0, wholesalePrice: 85 }, 'RETAIL'), null);
});

test('a pack saved as a bare number shows its real size', () => {
  const pack = { sellType: 'PACKAGED', unit: 'g', packSize: 100, packType: 'packet' } as const;
  assert.equal(itemLabel({ ...pack, label: '1000' }), '100 g Packet');
  assert.equal(itemLabel({ ...pack, label: 'Gift Box' }), 'Gift Box');
});

test('scan: ask only when both prices are set', () => {
  assert.deepEqual(scanSaleTypes({ retail_price: 100, wholesale_price: null }), ['RETAIL']);
  assert.deepEqual(scanSaleTypes({ retail_price: null, wholesale_price: 85 }), ['WHOLESALE']);
  assert.deepEqual(scanSaleTypes({ retail_price: 100, wholesale_price: 85 }), ['RETAIL', 'WHOLESALE']);
  assert.deepEqual(scanSaleTypes({ retail_price: 0, wholesale_price: null }), []);
});

test('stock value price: follows the selling type; loose counts at its smallest size', () => {
  const pack = { ...loose, sellType: 'PACKAGED', price: 640, wholesalePrice: 500 } as ProductVariant;
  assert.equal(stockPriceIn(pack, 'RETAIL'), 640);
  assert.equal(stockPriceIn(pack, 'WHOLESALE'), 500);
  assert.equal(stockPriceIn({ ...pack, wholesalePrice: null }, 'WHOLESALE'), null);
  assert.equal(stockPriceIn(loose, 'RETAIL'), 1000);
  assert.equal(stockPriceIn(loose, 'WHOLESALE'), 850);
  assert.equal(stockPriceIn({ ...loose, wholesaleTiers: [] }, 'WHOLESALE'), null);
});
