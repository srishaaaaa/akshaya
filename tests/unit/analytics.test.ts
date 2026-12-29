// Analytics: one filter for every card, chart, product list and transaction list.
// Run: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAnalytics, buildTrend, matchesBillFilter, type BillFilter } from '../../lib/analytics.ts';

const now = new Date();
const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 0, 1).toISOString();
const iso = (days: number) => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const bill = (no: string, sale_type: string, total: number, gst: number, extra: any = {}) => ({
  id: no, invoice_no: no, status: 'Completed', sale_type, grandTotal: total, grand_total: total, gstAmount: gst, gst_amount: gst,
  source: 'OFFLINE', payment_mode: 'CASH', customerPhone: '9876543210', date: at(0), discount: 0,
  items: [{ name: 'Rice', price: total - gst, qty: 1 }], ...extra,
});

const orders = [
  bill('R-GST', 'RETAIL', 105, 5),
  bill('R-NON', 'RETAIL', 200, 0, { payment_mode: 'GPAY' }),
  bill('W-GST', 'WHOLESALE', 1180, 180),
  bill('W-NON', 'WHOLESALE', 3000, 0, { date: at(400) }),
  bill('OLD', '', 50, 0, { date: at(400) }), // before Retail / Wholesale existed: Retail
  bill('CR-OPEN', 'WHOLESALE', 500, 0, { status: 'Pending', payment_mode: 'CREDIT', is_credit: true, credit_status: 'outstanding', amount_paid: 100 }),
  bill('CR-PAID', 'RETAIL', 300, 0, { payment_mode: 'CREDIT', is_credit: true, credit_status: 'paid', settle_mode: 'CASH', settle_cash: 300 }),
  // An older advance: the completed deposit row and its final invoice are one sale.
  bill('DEP-1', 'RETAIL', 700, 0, { is_advance: true, order_type: 'ADVANCE' }),
  bill('INV-9', 'RETAIL', 700, 0, { reference_number: 'DEP-1' }),
];
const advances = [
  { id: 'A-W', status: 'PENDING', sale_type: 'WHOLESALE', is_gst: false, gst_amount: 0, total_amount: 900, deposit_amount: 400, payment_mode: 'CASH', created_at: at(0), customer_phone: '9' },
];
const run = (scope: BillFilter['scope'], tax: BillFilter['tax'] = 'all', period: any = 'all', from = '', to = '') =>
  buildAnalytics({ orders, advanceOrders: advances, filter: { scope, tax }, period, from, to });

const expected: [BillFilter['scope'], BillFilter['tax'], string[]][] = [
  ['all', 'all', ['R-GST', 'R-NON', 'W-GST', 'W-NON', 'OLD', 'CR-PAID', 'INV-9']],
  ['retail', 'all', ['R-GST', 'R-NON', 'OLD', 'CR-PAID', 'INV-9']],
  ['retail', 'gst', ['R-GST']],
  ['retail', 'nongst', ['R-NON', 'OLD', 'CR-PAID', 'INV-9']],
  ['wholesale', 'all', ['W-GST', 'W-NON']],
  ['wholesale', 'gst', ['W-GST']],
  ['wholesale', 'nongst', ['W-NON']],
  ['gst', 'all', ['R-GST', 'W-GST']],
  ['nongst', 'all', ['R-NON', 'W-NON', 'OLD', 'CR-PAID', 'INV-9']],
];

for (const [scope, tax, nos] of expected) {
  test(`${scope} / ${tax}: right bills, and every figure and chart covers exactly those`, () => {
    const a = run(scope, tax);
    assert.deepEqual(a.bills.map((o: any) => o.id).sort(), [...nos].sort());
    const total = a.bills.reduce((s: number, o: any) => s + o.grandTotal, 0);
    assert.equal(a.totalRevenue, total);
    assert.equal(a.totalBills, nos.length);
    assert.equal(a.retail.revenue + a.wholesale.revenue, total);
    assert.equal(a.gst.revenue + a.nonGst.revenue, total);
    assert.equal(a.online.revenue + a.offline.revenue, total);
    assert.equal(a.trend.total, total);
    assert.equal(a.trend.bars.reduce((s, b) => s + b.value, 0), total);
    assert.equal(a.weekday.reduce((s, v) => s + v, 0), total);
    assert.equal(a.gstCollected, a.bills.reduce((s: number, o: any) => s + o.gstAmount, 0));
    assert.equal(a.itemsSold, nos.length);
    // Today's tab: the same filter
    const today = nos.filter((x) => !['W-NON', 'OLD'].includes(x));
    assert.deepEqual(a.today.orders.map((o: any) => o.id).sort(), today.sort());
  });
}

test('nested filters add up to their parent, and are separate from the top-level GST filters', () => {
  assert.equal(run('retail', 'gst').totalRevenue + run('retail', 'nongst').totalRevenue, run('retail').totalRevenue);
  assert.equal(run('wholesale', 'gst').totalRevenue + run('wholesale', 'nongst').totalRevenue, run('wholesale').totalRevenue);
  assert.equal(run('retail', 'gst').totalRevenue + run('wholesale', 'gst').totalRevenue, run('gst').totalRevenue);
  // A leftover nested choice never changes the top-level filters.
  assert.equal(run('gst', 'nongst').totalRevenue, run('gst').totalRevenue);
  assert.equal(run('all', 'gst').totalRevenue, run('all').totalRevenue);
});

test('money received, unpaid credit and open advances follow the selling type', () => {
  const w = run('wholesale').payTotals;
  assert.equal(w.credit.outstanding, 400);
  assert.equal(w.advance.deposits, 400);
  assert.equal(w.advance.pending, 500);
  assert.equal(w.cash, 1180 + 3000 + 100 + 400);
  const r = run('retail').payTotals;
  assert.equal(r.credit.outstanding, 0);
  assert.equal(r.advance.deposits, 0);
  assert.equal(r.gpay, 200);
  assert.equal(r.cash, 105 + 50 + 300 + 700);
  const all = run('all').payTotals;
  assert.equal(all.cash, w.cash + r.cash);
  assert.equal(run('wholesale', 'gst').payTotals.credit.outstanding, 0);
});

test('period and dates apply together with the bill filter, charts included', () => {
  const t = run('wholesale', 'all', 'today');
  assert.deepEqual(t.bills.map((o: any) => o.id), ['W-GST']);
  assert.equal(t.trend.unit, 'hour');
  assert.equal(t.trend.total, 1180);
  const c = run('wholesale', 'nongst', 'custom', iso(401), iso(399));
  assert.deepEqual(c.bills.map((o: any) => o.id), ['W-NON']);
  assert.equal(c.trend.bars.length, 3);
  assert.equal(c.trend.total, 3000);
  assert.equal(run('all', 'all', 'custom', iso(300), iso(200)).totalRevenue, 0);
});

test('trend bars match the period', () => {
  const n = new Date(2026, 11, 24, 12);
  assert.equal(buildTrend([], 'week', '', '', n).bars.length, 7);
  assert.equal(buildTrend([], 'month', '', '', n).bars.length, 31);
  assert.equal(buildTrend([], 'year', '', '', n).bars.length, 12);
  assert.equal(buildTrend([], 'custom', '2026-01-01', '2026-03-31', n).bars.length, 3);
  assert.equal(buildTrend([{ date: '2023-05-01T10:00:00', grandTotal: 10 }], 'all', '', '', n).bars.length, 4);
  assert.match(buildTrend([], 'week', '', '', n).title, /Week 52 of 2026/);
});

test('today search narrows the Today list only', () => {
  const a = buildAnalytics({ orders, filter: { scope: 'all', tax: 'all' }, period: 'all', from: '', to: '', todaySearch: 'w-gst' });
  assert.deepEqual(a.today.orders.map((o: any) => o.id), ['W-GST']);
  assert.equal(a.totalBills, 7);
});

test('a bill with a GST rate flag but no GST saved is Non-GST', () => {
  assert.equal(matchesBillFilter({ is_gst: true, gst_amount: 0 }, { scope: 'gst', tax: 'all' }), false);
});
