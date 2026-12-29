// Invoice titles: every sale (cash, UPI, card, split, credit, settled advance) is a TAX INVOICE.
// Only an advance deposit that is not settled yet is an ADVANCE RECEIPT.
// Run: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceTitleFor, getInvoiceTitle } from '../../lib/orderStatus.ts';

test('settled advance and normal sales are TAX INVOICE', () => {
  assert.equal(invoiceTitleFor({ isAdvance: true, isSettled: true }), 'TAX INVOICE');
  assert.equal(invoiceTitleFor({ isAdvance: false, isSettled: false }), 'TAX INVOICE');
  assert.equal(getInvoiceTitle({ payment_mode: 'CREDIT', is_credit: true, credit_status: 'outstanding' }), 'TAX INVOICE');
  assert.equal(getInvoiceTitle({ payment_mode: 'CASH' }), 'TAX INVOICE');
});

test('unsettled advance deposit is ADVANCE RECEIPT', () => {
  assert.equal(invoiceTitleFor({ isAdvance: true, isSettled: false }), 'ADVANCE RECEIPT');
});
