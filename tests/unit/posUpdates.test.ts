import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPrintQty } from '../../lib/inventory.ts';
import { sellingPriceLines } from '../../lib/barcodeLabel.ts';
import { orderSources, quotationOfOrder } from '../../lib/orderSource.ts';
import { matchesRoleFilter } from '../../lib/userRole.ts';
import { buildSplitDetails, metaToOrderFields } from '../../lib/orderMeta.ts';

test('printed quantities: own unit, no trailing zeros, no separators, nothing rounded away', () => {
  const kg = (q: number) => formatPrintQty(q, 'kg', 'LOOSE');
  assert.deepEqual([1, 2, 0.5, 1.5, 2.25, 1500].map(kg), ['1 kg', '2 kg', '500 g', '1.5 kg', '2.25 kg', '1500 kg']);
  assert.equal(kg(1.2345), '1.2345 kg');
  assert.equal(formatPrintQty(100, 'ml', 'LOOSE'), '100 ml');
  assert.equal(formatPrintQty(1.5, 'l', 'LOOSE'), '1.5 L');
  assert.equal(formatPrintQty(2, 'kg', 'LOOSE', 500_000), '1 kg');
  assert.equal(formatPrintQty(2, 'kg', 'LOOSE', 1_000_000), '2 kg');
  assert.equal(formatPrintQty(3, 'packet', 'PACKAGED'), '3');
});

test('barcode selling type fills lines 3 and 4 and names a missing price', () => {
  const p = { retail: 100, wholesale: 89.5 };
  assert.deepEqual(sellingPriceLines('RETAIL', p), { line3: 'Retail: ₹100' });
  assert.deepEqual(sellingPriceLines('WHOLESALE', p), { line3: 'Wholesale: ₹89.50' });
  assert.deepEqual(sellingPriceLines('BOTH', p), { line3: 'Retail: ₹100', line4: 'Wholesale: ₹89.50' });
  assert.deepEqual(sellingPriceLines('', p), {});
  assert.match(sellingPriceLines('BOTH', { retail: 100, wholesale: null }).problem || '', /^Wholesale price is not set/);
  assert.equal(sellingPriceLines('RETAIL', { retail: 100, wholesale: null }).problem, undefined);
});

test('a bill names the credit, advance or quotation it came from', () => {
  assert.deepEqual(orderSources({ invoice_no: 'INV-2026-00001', status: 'COMPLETED' }), []);
  assert.deepEqual(orderSources({ invoice_no: 'INV-2026-00002', status: 'COMPLETED', is_credit: true }).map((s) => [s.label, s.ref]), [
    ['Converted from Credit', 'INV-2026-00002'],
  ]);
  assert.deepEqual(orderSources({ invoice_no: 'INV-2026-00003', status: 'PENDING', is_credit: true, credit_status: 'outstanding' }), []);
  assert.deepEqual(orderSources({ invoice_no: 'INV-1', status: 'COMPLETED', reference_number: 'DEP-9', quotation_no: 'QT-2026-00004' }).map((s) => s.ref), ['DEP-9', 'QT-2026-00004']);
  const quotes = [{ id: 'q1', quotation_no: 'QT-1', converted_order_id: 'o1' }, { id: 'q2', quotation_no: 'QT-2', converted_order_id: null }];
  assert.equal(quotationOfOrder({ id: 'o1' }, quotes)?.id, 'q1');
  assert.equal(quotationOfOrder({ id: 'o2', quotation_id: 'q2' }, quotes)?.id, 'q2');
  assert.equal(quotationOfOrder({ id: 'o3', invoice_no: 'INV-3' }, quotes), null);
});

test('user role filter: unknown creators appear under All only', () => {
  assert.equal(matchesRoleFilter(null, 'ALL'), true);
  for (const r of ['admin', 'staff', 'sales'] as const) assert.equal(matchesRoleFilter(null, r), false);
  assert.equal(matchesRoleFilter('Sales', 'sales'), true);
  assert.equal(matchesRoleFilter('staff', 'admin'), false);
});

test('the creator is saved with the bill and read back', () => {
  const d = buildSplitDetails({ createdBy: 'sales' } as any);
  assert.equal((metaToOrderFields({ split_details: d }).fields as any).created_by, 'sales');
});
