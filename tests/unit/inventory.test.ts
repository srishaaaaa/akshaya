// Unit tests for the loose / packaged inventory maths (lib/inventory.ts).
// Run: npm run test:unit   (Node 22+, no extra packages)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toBase,
  fromBase,
  convert,
  looseAmount,
  packagedAmount,
  packingRequirement,
  formatBaseQty,
  sellTypeProblem,
  stockValueAtPrice,
  totalPacksLabel,
  variantDisplayName,
  formatItemStock,
  formatItemPrice,
  itemLabel,
  isItemLow,
  formatLineQty,
  lineRateSuffix,
  cartRequirements,
  soldQtyCaption,
  priceRowsToTiers,
  fixedPriceSummary,
  parsePositive,
  normalizeUnit,
} from '../../lib/inventory.ts';

test('TEST 1: loose stock is kept in milligrams', () => {
  assert.equal(toBase(10, 'kg'), 10_000_000);
  assert.equal(fromBase(10_000_000, 'kg'), 10);
  assert.equal(formatBaseQty(10_000_000, 'WEIGHT'), '10 kg');
});

test('TEST 2: 100 g at ₹700/kg is ₹70 and leaves 9.9 kg', () => {
  assert.equal(looseAmount(100, 'g', 700, 'kg'), 70);
  const left = toBase(10, 'kg') - toBase(100, 'g');
  assert.equal(formatBaseQty(left, 'WEIGHT'), '9.9 kg');
});

test('TEST 3: 375 g at ₹700/kg is ₹262.50', () => {
  assert.equal(looseAmount(375, 'g', 700, 'kg'), 262.5);
  assert.equal(looseAmount(0.375, 'kg', 700, 'kg'), 262.5);
});

test('TEST 4: 250 ml at ₹400/L is ₹100 and leaves 4.75 L', () => {
  assert.equal(looseAmount(250, 'ml', 400, 'l'), 100);
  assert.equal(formatBaseQty(toBase(5, 'l') - toBase(250, 'ml'), 'VOLUME'), '4.75 L');
});

test('weight and volume are never mixed', () => {
  assert.throws(() => convert(1, 'kg', 'l'));
  assert.throws(() => looseAmount(100, 'ml', 700, 'kg'));
  assert.throws(() => packingRequirement(1, 100, 'ml', 'kg'));
});

test('TEST 8: packaged sale is packs × price', () => {
  assert.equal(packagedAmount(2, 75), 150);
  assert.equal(formatItemStock({ sellType: 'PACKAGED', unit: 'g', stockBase: 18, packType: 'packet' }), '18 packets');
});

test('TEST 9: ten 100 g packets need 1 kg of loose stock', () => {
  assert.equal(packingRequirement(10, 100, 'g', 'kg'), 1_000_000);
  assert.throws(() => packingRequirement(2.5, 100, 'g', 'kg'));
  assert.throws(() => packingRequirement(0, 100, 'g', 'kg'));
});

test('labels and prices show their own units', () => {
  assert.equal(itemLabel({ sellType: 'PACKAGED', unit: 'g', packSize: 100, packType: 'packet' }), '100 g Packet');
  assert.equal(itemLabel({ sellType: 'PACKAGED', unit: 'piece', packSize: 1, packType: 'piece' }), 'Piece');
  assert.equal(itemLabel({ sellType: 'PACKAGED', unit: 'piece', packSize: 10, packType: 'box' }), 'Box of 10');
  assert.equal(itemLabel({ sellType: 'LOOSE', unit: 'kg', packSize: null, packType: null }), 'Loose');
  assert.equal(formatItemPrice({ sellType: 'LOOSE', unit: 'kg', packType: null, price: 700 }), '₹700.00 / kg');
  assert.equal(formatLineQty(0.1, 'kg', 'LOOSE'), '100 g');
  assert.equal(formatLineQty(2, 'piece', 'PACKAGED'), '2');
  assert.equal(lineRateSuffix('kg', 'LOOSE'), '/kg');
  assert.equal(lineRateSuffix('piece', 'PACKAGED'), '');
});

test('low stock is checked per option in its own units', () => {
  // 900 g left, alert at 1 kg -> low
  assert.equal(isItemLow({ stockBase: 900_000, lowStockBase: 1_000_000 }, 5, 'LOOSE'), true);
  // loose with no alert of its own ignores the shop's default pack count (5 mg would be silly)
  assert.equal(isItemLow({ stockBase: 3, lowStockBase: 0 }, 5, 'LOOSE'), false);
  // packs fall back to the shop default
  assert.equal(isItemLow({ stockBase: 3, lowStockBase: 0 }, 5, 'PACKAGED'), true);
  assert.equal(isItemLow({ stockBase: 0, lowStockBase: 0 }, 0, 'LOOSE'), true);
});

test('TEST 10/11: a mixed cart needs stock per option', () => {
  const need = cartRequirements([
    { stock_item_id: 'loose', sell_type: 'LOOSE', unit: 'kg', qty: 0.1 },
    { stock_item_id: 'loose', sell_type: 'LOOSE', unit: 'kg', qty: 0.275 },
    { stock_item_id: 'pack100', sell_type: 'PACKAGED', unit: 'piece', qty: 2 },
    { stock_item_id: null, sell_type: null, unit: null, qty: 1 },
  ]);
  assert.equal(need.get('loose'), 375_000);
  assert.equal(need.get('pack100'), 2);
  assert.equal(need.size, 2);
});

test('input parsing refuses blank, zero and negative quantities', () => {
  assert.equal(parsePositive(''), null);
  assert.equal(parsePositive('0'), null);
  assert.equal(parsePositive('-1'), null);
  assert.equal(parsePositive('abc'), null);
  assert.equal(parsePositive('0.375'), 0.375);
  assert.equal(normalizeUnit('KG'), 'kg');
  assert.equal(normalizeUnit('Litre'), 'l');
});

test('fixed loose prices: typed quantity + price rows', () => {
  // kg rows: 1 kg = 700, 2 kg = 1300 (stored in mg), blank rows skipped, sorted
  const kg = priceRowsToTiers([{ qty: '2', price: '1300' }, { qty: '1', price: '700' }, { qty: '', price: '' }], 'kg');
  assert.deepEqual(kg.tiers, [{ qty_base: 1_000_000, price: 700 }, { qty_base: 2_000_000, price: 1300 }]);
  // g rows and 0.5 kg = 500 g
  assert.deepEqual(priceRowsToTiers([{ qty: '100', price: '80' }], 'g').tiers, [{ qty_base: 100_000, price: 80 }]);
  assert.deepEqual(priceRowsToTiers([{ qty: '0.5', price: '360' }], 'kg').tiers, [{ qty_base: 500_000, price: 360 }]);
  // ml / L
  assert.deepEqual(priceRowsToTiers([{ qty: '250', price: '90' }], 'ml').tiers, [{ qty_base: 250, price: 90 }]);
  assert.deepEqual(priceRowsToTiers([{ qty: '1', price: '300' }], 'l').tiers, [{ qty_base: 1000, price: 300 }]);
  // invalid: duplicate, zero, negative, half-filled, text
  assert.match(priceRowsToTiers([{ qty: '1', price: '700' }, { qty: '1', price: '650' }], 'kg').error || '', /twice/);
  assert.match(priceRowsToTiers([{ qty: '0', price: '700' }], 'kg').error || '', /above 0/);
  assert.match(priceRowsToTiers([{ qty: '1', price: '-5' }], 'kg').error || '', /more than/);
  assert.match(priceRowsToTiers([{ qty: '1', price: '' }], 'kg').error || '', /selling price/);
  assert.match(priceRowsToTiers([{ qty: 'abc', price: '10' }], 'kg').error || '', /number/);
  assert.deepEqual(priceRowsToTiers([], 'kg').tiers, []);
});

test('fixed loose prices: bill line text and stock needed', () => {
  assert.equal(formatLineQty(1, 'kg', 'LOOSE', 200_000), '200 g');
  assert.equal(formatLineQty(2, 'kg', 'LOOSE', 200_000), '2 × 200 g');
  assert.equal(lineRateSuffix('kg', 'LOOSE', 200_000), '/200 g');
  assert.equal(soldQtyCaption(2, 'kg', 'LOOSE', 15, 200_000), '2 × 200 g @ ₹15.00/200 g');
  const need = cartRequirements([
    { stock_item_id: 'rice', sell_type: 'LOOSE', unit: 'kg', qty: 2, tier_qty_base: 200_000 },
    { stock_item_id: 'rice', sell_type: 'LOOSE', unit: 'kg', qty: 0.1 },
  ]);
  assert.equal(need.get('rice'), 500_000);
  assert.equal(fixedPriceSummary([{ qtyBase: 500_000, price: 35 }, { qtyBase: 200_000, price: 15 }], 'kg'), '₹15.00 / 200 g · 2 sizes');
});

test('inventory row: variant names, all packs together, stock value at selling price', () => {
  assert.equal(variantDisplayName('100 g Packet'), '100 g');
  assert.equal(variantDisplayName('100 gram packet'), '100 gram');
  assert.equal(variantDisplayName('Packet'), 'Packet');
  assert.equal(variantDisplayName('1 L Bottle'), '1 L Bottle');

  assert.equal(totalPacksLabel([{ stockBase: 5, packType: 'packet' }, { stockBase: 5, packType: 'packet' }]), '10 Packets');
  assert.equal(totalPacksLabel([{ stockBase: 1, packType: 'packet' }, { stockBase: 0, packType: 'packet' }]), '1 Packet');
  assert.equal(totalPacksLabel([{ stockBase: 7, packType: 'packet' }, { stockBase: 2, packType: 'box' }]), '9 Packs');

  assert.deepEqual(stockValueAtPrice([{ stock: 5, price: 200 }, { stock: 5, price: 500 }]), { value: 3500, missingPrice: 0 });
  assert.deepEqual(stockValueAtPrice([{ stock: 4, price: 200 }, { stock: 5, price: 0 }]), { value: 800, missingPrice: 1 });
  assert.deepEqual(stockValueAtPrice([{ stock: 0, price: 0 }, { stock: -3, price: 10 }]), { value: 0, missingPrice: 0 });
  assert.equal(stockValueAtPrice([{ stock: 3, price: 0.1 }]).value, 0.3);
});

test('a product is Loose or Packaged, never both', () => {
  assert.equal(sellTypeProblem(['LOOSE']), null);
  assert.equal(sellTypeProblem(['PACKAGED', 'PACKAGED']), null);
  assert.match(sellTypeProblem(['LOOSE', 'PACKAGED']) || '', /not both/);
  // A saved product keeps its type
  assert.equal(sellTypeProblem(['PACKAGED'], ['PACKAGED']), null);
  assert.match(sellTypeProblem(['PACKAGED', 'LOOSE'], ['PACKAGED']) || '', /not both/);
  assert.match(sellTypeProblem(['LOOSE'], ['PACKAGED']) || '', /saved as Packaged/);
  // Saved with both before the rule: may stay, or drop one
  assert.equal(sellTypeProblem(['LOOSE', 'PACKAGED'], ['LOOSE', 'PACKAGED']), null);
  assert.equal(sellTypeProblem(['LOOSE'], ['LOOSE', 'PACKAGED']), null);
});
