import test from 'node:test';
import assert from 'node:assert/strict';
import { packWord } from '../../lib/inventory.ts';
import { quoteQty, quoteRateFor } from '../../lib/quotations.ts';

const G = 1000; // loose stock is kept in milligrams

test('a loose quotation line shows one quantity with one unit', () => {
  const loose = (qty: number, grams: number) => quoteQty({ qty, unit: 'g', sellType: 'LOOSE', tierQtyBase: grams * G });
  assert.equal(loose(1, 300), '300 g');
  assert.equal(loose(5, 300), '1.5 kg');
  assert.equal(loose(5, 10_000), '50 kg');
  assert.equal(loose(2, 250), '500 g');
});

test('packs show the count and the pack type once', () => {
  assert.equal(quoteQty({ qty: 1, unit: 'packet', sellType: 'PACKAGED' }), '1 Packet');
  assert.equal(quoteQty({ qty: 50, unit: 'packet', sellType: 'PACKAGED' }), '50 Packets');
  assert.equal(quoteQty({ qty: 3, unit: 'box', sellType: 'PACKAGED' }), '3 Boxes');
});

test('no trailing zeros and no thousands separators', () => {
  assert.equal(quoteQty({ qty: 1500, unit: 'packet', sellType: 'PACKAGED' }), '1500 Packets');
  assert.doesNotMatch(quoteQty({ qty: 2, unit: 'kg', sellType: 'LOOSE', tierQtyBase: 750_000 * G }), /,|\.0/);
});

test('the rate names the size only when the line has more than one of it', () => {
  assert.equal(quoteRateFor({ qty: 5, unit: 'g', sellType: 'LOOSE', tierQtyBase: 300 * G }), '300 g');
  assert.equal(quoteRateFor({ qty: 1, unit: 'g', sellType: 'LOOSE', tierQtyBase: 300 * G }), '');
});

test('the pack type is shown with a capital letter', () => {
  assert.equal(packWord('packet'), 'Packet');
  assert.equal(packWord('BOX'), 'Box');
  assert.equal(packWord(null), 'Pack');
});
