// Item-level GST, Retail / Wholesale and quotation CSV (2026-12-20 update).
// Run: npm run test:unit
// With RNR_TEST_PSQL set to a psql command for a SCRATCH database that has the setup SQL applied
// (e.g. RNR_TEST_PSQL="psql -h /tmp -p 5433 -U postgres -d rnr_fresh"), the same random bills are
// also worked out by the database function rnr_bill_calc and must match to the paisa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { calcLineTaxBill, gstinProblem, hasLineTax, lineTaxFields, parseGstRate, productTax } from '../../lib/gst.ts';
import { csvCell, csvText } from '../../lib/csv.ts';

test('exclusive GST is added on top: 2 × ₹100 at 18% = ₹236', () => {
  const b = calcLineTaxBill({ items: [{ price: 100, qty: 2, gst_rate: 18, tax_mode: 'exclusive' }] });
  assert.equal(b.taxable, 200);
  assert.equal(b.gst, 36);
  assert.equal(b.cgst, 18);
  assert.equal(b.sgst, 18);
  assert.equal(b.grandTotal, 236);
  assert.equal(b.mode, 'exclusive');
});

test('inclusive GST is inside the price: ₹118 at 18% = ₹100 + ₹18, total stays ₹118', () => {
  const b = calcLineTaxBill({ items: [{ price: 118, qty: 1, gst_rate: 18, tax_mode: 'inclusive' }] });
  assert.equal(b.taxable, 100);
  assert.equal(b.gst, 18);
  assert.equal(b.grandTotal, 118);
});

test('several rates: one breakdown row per rate, no GST counted twice, delivery not taxed', () => {
  const b = calcLineTaxBill({
    items: [
      { price: 100, qty: 2, gst_rate: 18, tax_mode: 'exclusive' },
      { price: 105, qty: 1, gst_rate: 5, tax_mode: 'inclusive' },
      { price: 50, qty: 1, gst_rate: 0, tax_mode: 'inclusive' },
    ],
    delivery: 40,
  });
  assert.equal(b.subtotal, 355);
  assert.equal(b.gst, 41);
  assert.equal(b.grandTotal, 431);
  assert.deepEqual(b.breakdown.map((r) => r.rate), [5, 18]);
  assert.equal(b.breakdown[0].inclusive, 5);
  assert.equal(b.breakdown[1].exclusive, 36);
  assert.equal(b.singleRate, null);
  assert.equal(b.mode, 'mixed');
  for (const r of b.breakdown) assert.equal(Math.round((r.cgst + r.sgst) * 100), Math.round(r.gst * 100));
});

test('discount and coupon are shared over the lines before GST and add up exactly', () => {
  const b = calcLineTaxBill({
    items: [
      { price: 33.33, qty: 3, gst_rate: 12, tax_mode: 'exclusive' },
      { price: 10, qty: 1, gst_rate: 5, tax_mode: 'inclusive' },
      { price: 0.7, qty: 7, gst_rate: 18, tax_mode: 'exclusive' },
    ],
    manualDiscount: 10,
    couponDiscount: 5.55,
  });
  const shared = b.lines.reduce((n, l) => n + Math.round(l.discount * 100), 0);
  assert.equal(shared, 1555);
  assert.equal(b.discount, 15.55);
  assert.equal(Math.round(b.grandTotal * 100), b.lines.reduce((n, l) => n + Math.round(l.total * 100), 0));
});

test('loose weights: 0.25 kg × ₹700 = ₹175', () => {
  const b = calcLineTaxBill({ items: [{ price: 700, qty: 0.25, gst_rate: 5, tax_mode: 'inclusive' }] });
  assert.equal(b.subtotal, 175);
  assert.equal(b.grandTotal, 175);
});

test('GST rate: presets, custom, refused values', () => {
  assert.equal(parseGstRate('18'), 18);
  assert.equal(parseGstRate('7.5'), 7.5);
  assert.equal(parseGstRate(''), null);
  assert.equal(parseGstRate('-1'), null);
  assert.equal(parseGstRate('101'), null);
});

test('a product without its own GST uses the shop default; its own GST wins', () => {
  const shop = { gstOn: false, rate: 5, mode: 'inclusive' as const };
  assert.deepEqual(productTax({ gstRate: null }, shop), { gst_rate: 0, tax_mode: 'inclusive', fromDefault: true });
  assert.deepEqual(productTax({ gstRate: 12, gstMode: 'exclusive' }, shop), { gst_rate: 12, tax_mode: 'exclusive', fromDefault: false });
  assert.equal(productTax({ gstRate: null }, { ...shop, gstOn: true }).gst_rate, 5);
});

test('old bills (no line GST) stay on the old bill-level maths', () => {
  assert.equal(hasLineTax([{ price: 1, qty: 1 }]), false);
  assert.equal(hasLineTax([{ price: 1, qty: 1, gst_rate: 0 }]), true);
  assert.deepEqual(lineTaxFields({ price: 1 }), {});
  assert.deepEqual(lineTaxFields({ gst_rate: '5', tax_mode: 'EXCLUSIVE', price_type: 'wholesale', hsn_code: '0904' }), {
    gst_rate: 5, tax_mode: 'exclusive', price_type: 'WHOLESALE', hsn_code: '0904',
  });
});

test('GSTIN check', () => {
  assert.equal(gstinProblem('33ABCDE1234F1Z5'), null);
  assert.equal(gstinProblem(' 33abcde1234f1z5 '), null);
  assert.equal(gstinProblem(''), null);
  assert.match(gstinProblem('33ABCDE1234F1Z') || '', /15|format/i);
  assert.match(gstinProblem('33ABCDE1234F1X5') || '', /format/i);
});

test('CSV: UTF-8 mark for Tamil names, quoting, formulas made plain text', () => {
  const text = csvText(['Customer', 'Total'], [['முருகன் ஸ்டோர்ஸ், சென்னை', 125], ['=HYPERLINK("x")', -5]]);
  assert.ok(text.startsWith('\uFEFF'));
  assert.ok(text.includes('"முருகன் ஸ்டோர்ஸ், சென்னை",125'));
  assert.ok(text.includes(`"'=HYPERLINK(""x"")",-5`));
  assert.equal(csvCell(-5), '-5');
});

// ── Same answers as the database (rnr_bill_calc), on random bills ──────────────────────────
const psql = process.env.RNR_TEST_PSQL;
test('random bills: browser and database agree to the paisa', { skip: !psql && 'set RNR_TEST_PSQL to compare with the database' }, () => {
  let seed = 20261220;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const rates = [0, 3, 5, 12, 18, 28, 40, 7.5];
  const cases = Array.from({ length: 300 }, () => {
    const items = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => ({
      price: Math.round(rnd() * 200000) / 100,
      qty: rnd() < 0.3 ? Math.round(rnd() * 5000) / 1000 : 1 + Math.floor(rnd() * 9),
      gst_rate: rates[Math.floor(rnd() * rates.length)],
      tax_mode: rnd() < 0.5 ? 'inclusive' : 'exclusive',
    }));
    const gross = items.reduce((n, i) => n + i.price * i.qty, 0);
    const discount = rnd() < 0.5 ? Math.round(rnd() * gross * 30) / 100 : 0;
    const delivery = rnd() < 0.3 ? Math.round(rnd() * 10000) / 100 : 0;
    return { items, discount, delivery };
  });
  const values = cases
    .map((c, i) => `(${i}, '${JSON.stringify(c.items.map((it) => ({ base_price: it.price, quantity: it.qty, gst_rate: it.gst_rate, tax_mode: it.tax_mode })))}'::jsonb, ${c.discount}, ${c.delivery})`)
    .join(',\n');
  const sql = `SELECT json_agg(rnr_bill_calc(items, d, del) ORDER BY i) FROM (VALUES ${values}) AS t(i, items, d, del);`;
  const out = execSync(`${psql} -At`, { input: sql, encoding: 'utf8' });
  const db = JSON.parse(out.trim());
  cases.forEach((c, i) => {
    const b = calcLineTaxBill({ items: c.items, manualDiscount: c.discount, delivery: c.delivery });
    const r = db[i];
    assert.equal(Number(r.grand_total), b.grandTotal, `case ${i} total`);
    assert.equal(Number(r.gst), b.gst, `case ${i} gst`);
    assert.equal(Number(r.taxable), b.taxable, `case ${i} taxable`);
    assert.equal(Number(r.subtotal), b.subtotal, `case ${i} subtotal`);
  });
});
