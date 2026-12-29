import test from 'node:test';
import assert from 'node:assert/strict';
import { realCustomerName } from '../../lib/customerName.ts';
import { normalizeOrder } from '../../lib/normalizeOrder.ts';
import { buildCustomerMessage } from '../../lib/invoiceMessage.ts';
import { buildQuotationMessage, quotationCsvRows, quotationFromRow } from '../../lib/quotations.ts';

test('a typed name is kept, blanks and old stand-ins are no name', () => {
  assert.equal(realCustomerName('  Priya '), 'Priya');
  assert.equal(realCustomerName('Guestline Stores'), 'Guestline Stores');
  for (const n of ['', null, undefined, 'Guest', 'Walk-in', 'WALK-IN CUSTOMER', 'Counter Customer', 'நேரடி வாடிக்கையாளர்']) {
    assert.equal(realCustomerName(n), '');
  }
});

test('a saved sale without a name shows Walk-in and keeps the mobile number, quotations too', () => {
  for (const customer_name of ['', null, undefined, '   ', 'Guest', 'Walk-in Customer']) {
    const o = normalizeOrder({ invoice_no: 'INV-2026-00001', customer_name, phone: '9876543210', total: 100, items: [] });
    assert.equal(o?.customer_name, 'Walk-in');
    assert.equal(o?.customerName, 'Walk-in');
    assert.equal(o?.customerPhone, '9876543210');
  }
  assert.equal(normalizeOrder({ customer_name: '', status: 'QUOTATION', total: 1, items: [] })?.customer_name, 'Walk-in');
  assert.equal(normalizeOrder({ customer_name: 'Priya', total: 1, items: [] })?.customer_name, 'Priya');
});

test('the WhatsApp message greets by name only when there is one', () => {
  const msg = (customerName: string) => buildCustomerMessage({ customerName, docLabel: 'tax invoice', docNo: 'INV-2026-00001', summary: [], link: 'https://example.com' });
  assert.match(msg('Priya'), /^Hello Priya!/);
  assert.match(msg('Guest'), /^Hello!/);
  assert.match(msg(''), /^Hello!/);
  assert.match(msg('Walk-in'), /^Hello!/);
});

test('a quotation without a name is stored blank, exported as Walk-in and greeted without a name', () => {
  const row = { id: 'q1', quotation_no: 'QT-2026-00001', customer_name: '  ', phone: '9876543210', status: 'OPEN', grand_total: 100, quotation_date: '2026-12-29', valid_until: '2027-01-28' };
  const q = quotationFromRow(row);
  assert.equal(q.customer_name, ''); // the edit form and Convert to Invoice start with an empty name box
  assert.equal(quotationCsvRows([q])[0][1], 'Walk-in');
  assert.equal(quotationCsvRows([q])[0][2], '9876543210');
  assert.match(buildQuotationMessage(q, 'Shop', 'https://example.com'), /^Hello!/);
  const named = quotationFromRow({ ...row, customer_name: 'Priya' });
  assert.equal(quotationCsvRows([named])[0][1], 'Priya');
});
