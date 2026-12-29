// lib/analytics.ts
//
// Every number and chart on the Analytics page comes from buildAnalytics(), so one filter
// (bill type + nested GST + period / dates) always covers the whole page.
//
// Which sales count
//  - Completed bills only. An unpaid credit bill counts once it is settled, an advance once its
//    balance is received; quotations are not orders and never count.
//  - An older advance (DEP row + final invoice row) counts once (dedupeAdvance).
//  - Retail / Wholesale is the selling type saved on the bill. GST / Non-GST is the GST amount saved
//    on the bill.
//  - Money received (payTotals) also covers deposits of open advances and part payments of credit
//    bills, by the same filter.

import { dedupeAdvance, isAdvanceRow, summarizeCashflow, type CashflowSummary } from './paymentSplit';
import { isDateInPeriod, type PeriodKey } from './period';

/** Top row of the Analytics filter. */
export type BillScope = 'all' | 'retail' | 'wholesale' | 'gst' | 'nongst';
/** Second row, offered under Retail and under Wholesale only. */
export type TaxScope = 'all' | 'gst' | 'nongst';
export type BillFilter = { scope: BillScope; tax: TaxScope };

/** The filter buttons. GST and Non-GST are shown inside each of them, not as buttons of their own. */
export const BILL_SCOPES: readonly (readonly [BillScope, string])[] = [
  ['all', 'All Bills'],
  ['gst', 'GST'],
  ['nongst', 'Non-GST'],
];

export const TAX_SCOPES: readonly (readonly [TaxScope, string])[] = [
  ['all', 'All'],
  ['gst', 'GST'],
  ['nongst', 'Non-GST'],
];

export const hasNestedTax = (scope: BillScope): boolean => scope === 'retail' || scope === 'wholesale';

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
const r2 = (x: number): number => Math.round((x + Number.EPSILON) * 100) / 100;
const up = (v: unknown): string => String(v ?? '').toUpperCase();

/** Saved selling type of a bill. Bills from before Retail / Wholesale existed are Retail. */
export const isWholesaleBill = (o: any): boolean => up(o?.sale_type ?? o?.saleType) === 'WHOLESALE';

/** GST saved on the bill, in rupees. */
export const billGst = (o: any): number => n(o?.gstAmount ?? o?.gst_amount ?? o?.total_gst);

export const isGstBill = (o: any): boolean => {
  const saved = o?.gstAmount ?? o?.gst_amount ?? o?.total_gst;
  if (saved === undefined || saved === null || saved === '') return Boolean(o?.isGst ?? o?.is_gst);
  return n(saved) > 0;
};

/** The one rule that decides whether a bill belongs to the chosen filter. */
export function matchesBillFilter(o: any, f: BillFilter): boolean {
  if (f.scope === 'gst') return isGstBill(o);
  if (f.scope === 'nongst') return !isGstBill(o);
  if (f.scope === 'retail' || f.scope === 'wholesale') {
    if (isWholesaleBill(o) !== (f.scope === 'wholesale')) return false;
    if (f.tax === 'gst') return isGstBill(o);
    if (f.tax === 'nongst') return !isGstBill(o);
  }
  return true;
}

/** "Retail GST", "Wholesale", "Non-GST"... ('' for all bills). */
export function billFilterLabel(f: BillFilter): string {
  if (f.scope === 'all') return '';
  if (f.scope === 'gst') return 'GST';
  if (f.scope === 'nongst') return 'Non-GST';
  const base = f.scope === 'retail' ? 'Retail' : 'Wholesale';
  return f.tax === 'all' ? base : `${base} ${f.tax === 'gst' ? 'GST' : 'Non-GST'}`;
}

const amountOf = (o: any): number => n(o?.grandTotal ?? o?.grand_total ?? o?.total);
const isRealItem = (it: any): boolean => Boolean(it?.name) && !String(it.name).startsWith('GST (');
const itemsQty = (o: any): number =>
  (o?.items || []).reduce((s: number, it: any) => s + (isRealItem(it) ? n(it.qty) : 0), 0);

export type ItemSale = { name: string; revenue: number; qty: number };
export type TrendBar = { key: string; label: string; title: string; value: number };
export type Trend = { title: string; unit: 'hour' | 'day' | 'month' | 'year'; bars: TrendBar[]; max: number; total: number; average: number };

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HOUR = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`;

function sumItems(orders: any[]): Record<string, ItemSale> {
  const out: Record<string, ItemSale> = {};
  for (const o of orders) {
    for (const it of o.items || []) {
      if (!isRealItem(it)) continue;
      const e = (out[it.name] ||= { name: it.name, revenue: 0, qty: 0 });
      e.revenue += n(it.price) * n(it.qty);
      e.qty += n(it.qty);
    }
  }
  for (const e of Object.values(out)) {
    e.revenue = r2(e.revenue);
    e.qty = Math.round(e.qty * 1000) / 1000;
  }
  return out;
}
const top5 = (m: Record<string, ItemSale>): ItemSale[] => Object.values(m).sort((a, b) => b.revenue - a.revenue).slice(0, 5);
const revenueOf = (list: any[]): number => r2(list.reduce((s, o) => s + amountOf(o), 0));

/** ISO week number of the year (Monday start). */
export function weekOfYear(d: Date): number {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 3);
  const firstThursday = new Date(t.getFullYear(), 0, 4);
  firstThursday.setDate(firstThursday.getDate() - ((firstThursday.getDay() + 6) % 7) + 3);
  return 1 + Math.round((t.getTime() - firstThursday.getTime()) / 604800000);
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayDiff = (a: Date, b: Date) => Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86400000);

/**
 * Revenue over time for exactly the bills given. The bars follow the chosen period (hours of today,
 * days of the week / month, months of the year, or the date range) and always add up to the total.
 */
export function buildTrend(orders: any[], period: PeriodKey, from: string, to: string, now: Date): Trend {
  const dates = orders.map((o) => new Date(o.date)).filter((d) => !isNaN(d.getTime())).sort((a, b) => a.getTime() - b.getTime());
  const first = dates[0] || now;
  const last = dates[dates.length - 1] || now;
  const bars: TrendBar[] = [];
  const byDays = (start: Date, count: number, label: (d: Date) => string) => {
    for (let i = 0; i < count; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      bars.push({
        key: `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`,
        label: label(d),
        title: `${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`,
        value: 0,
      });
    }
  };
  const byMonths = (sy: number, sm: number, count: number, withYear: boolean) => {
    for (let i = 0; i < count; i++) {
      const d = new Date(sy, sm + i, 1);
      bars.push({
        key: `${d.getFullYear()}-${d.getMonth()}`,
        label: withYear ? `${MONTH_NAMES[d.getMonth()]} ${String(d.getFullYear()).slice(2)}` : MONTH_NAMES[d.getMonth()],
        title: `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`,
        value: 0,
      });
    }
  };
  const monthsBetween = (a: Date, b: Date) => (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + 1;

  let unit: Trend['unit'] = 'month';
  let title = 'Revenue Trend';
  if (period === 'today') {
    unit = 'hour';
    title = 'Revenue Today by Hour';
    // Shop hours, widened when a bill falls outside them.
    const lo = Math.min(8, dates.length ? first.getHours() : 8);
    const hi = Math.max(21, dates.length ? last.getHours() : 21);
    for (let h = lo; h <= hi; h++) bars.push({ key: String(h), label: HOUR(h), title: HOUR(h), value: 0 });
  } else if (period === 'week') {
    unit = 'day';
    title = `Revenue Trend This Week (Week ${weekOfYear(now)} of ${now.getFullYear()})`;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    byDays(monday, 7, (d) => `${DAY_NAMES[(d.getDay() + 6) % 7]} ${d.getDate()}`);
  } else if (period === 'month') {
    unit = 'day';
    title = `Revenue Trend This Month (${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()})`;
    byDays(new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(), (d) => String(d.getDate()));
  } else if (period === 'year') {
    title = `Revenue Trend This Year ${now.getFullYear()}`;
    byMonths(now.getFullYear(), 0, 12, false);
  } else {
    // All time, or a From / To range.
    const start = period === 'custom' && from ? new Date(`${from}T00:00:00`) : first;
    const end = period === 'custom' && to ? new Date(`${to}T00:00:00`) : period === 'custom' && !from ? last : last > now ? last : now;
    title = period === 'custom' ? 'Revenue Trend for the Selected Dates' : 'Revenue Trend All Time';
    const days = dayDiff(start, end) + 1;
    const months = monthsBetween(start, end);
    if (period === 'custom' && days <= 31) {
      unit = 'day';
      byDays(start, Math.max(1, days), (d) => (days <= 14 ? `${d.getDate()} ${MONTH_NAMES[d.getMonth()]}` : String(d.getDate())));
    } else if (period === 'all' && start.getFullYear() === end.getFullYear()) {
      title = `Revenue Trend All Time ${end.getFullYear()}`;
      byMonths(end.getFullYear(), 0, 12, false);
    } else if (months <= 24) {
      byMonths(start.getFullYear(), start.getMonth(), Math.max(1, months), start.getFullYear() !== end.getFullYear());
    } else {
      unit = 'year';
      for (let y = start.getFullYear(); y <= end.getFullYear(); y++) bars.push({ key: String(y), label: String(y), title: String(y), value: 0 });
    }
  }

  const at = new Map(bars.map((b) => [b.key, b]));
  for (const o of orders) {
    const d = new Date(o.date);
    if (isNaN(d.getTime())) continue;
    const key =
      unit === 'hour'
        ? String(d.getHours())
        : unit === 'day'
          ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
          : unit === 'month'
            ? `${d.getFullYear()}-${d.getMonth()}`
            : String(d.getFullYear());
    const b = at.get(key);
    if (b) b.value += amountOf(o);
  }
  for (const b of bars) b.value = r2(b.value);
  const total = r2(bars.reduce((s, b) => s + b.value, 0));
  const sold = bars.filter((b) => b.value > 0).length;
  return { title, unit, bars, max: Math.max(...bars.map((b) => b.value), 1), total, average: sold ? r2(total / sold) : 0 };
}

export type AnalyticsInput = {
  /** Bills as the page holds them (completed advances included). */
  orders: any[];
  /** Advance orders; only the open ones are used, for deposits and pending balances. */
  advanceOrders?: any[];
  filter: BillFilter;
  period: PeriodKey;
  from: string;
  to: string;
  /** Search box of Today's Sales: narrows that tab only. */
  todaySearch?: string;
  now?: Date;
};

export function buildAnalytics(input: AnalyticsInput) {
  const { orders, advanceOrders = [], filter, period, from, to, todaySearch = '', now = new Date() } = input;

  // Completed sales of the chosen bill type, each once.
  const realized = dedupeAdvance(orders.filter((o) => up(o?.status) === 'COMPLETED'), orders).filter((o) => matchesBillFilter(o, filter));
  const bills = realized.filter((o) => isDateInPeriod(o.date, period, from, to));

  const split = (keep: (o: any) => boolean) => {
    const list = bills.filter(keep);
    return { revenue: revenueOf(list), count: list.length };
  };
  const itemSales = sumItems(bills);
  const topItems = top5(itemSales);
  const totalRevenue = revenueOf(bills);

  const weekday = [0, 0, 0, 0, 0, 0, 0];
  for (const o of bills) weekday[(new Date(o.date).getDay() + 6) % 7] += amountOf(o);

  // Money received per payment mode: unpaid credit counts its part payments, an open advance its deposit.
  const openAdvances = advanceOrders
    .filter((a) => !['COMPLETED', 'CANCELLED', 'CANCELED'].includes(up(a?.status)))
    .map((a) => ({
      ...a,
      is_advance: true,
      invoice_no: a.id,
      date: a.date ?? a.created_at,
      amount_paid: a.deposit_amount ?? a.amount_paid,
      total: a.total_amount ?? a.grand_total ?? a.total,
    }));
  const payTotals: CashflowSummary = summarizeCashflow(
    dedupeAdvance([...orders.filter((o) => up(o?.status) === 'COMPLETED' || !isAdvanceRow(o)), ...openAdvances], orders).filter(
      (o) => matchesBillFilter(o, filter) && isDateInPeriod(o.date ?? o.created_at, period, from, to),
    ),
  );

  const q = todaySearch.trim().toLowerCase();
  const todayOrders = realized.filter(
    (o) =>
      isDateInPeriod(o.date, 'today', '', '') &&
      (!q ||
        String(o.customerPhone || '').includes(q) ||
        String(o.invoiceNo || o.invoice_no || o.id || '').toLowerCase().includes(q)),
  );
  const todayOnline = todayOrders.filter((o) => o.source === 'ONLINE');
  const todayOffline = todayOrders.filter((o) => o.source === 'OFFLINE');

  return {
    bills,
    totalBills: bills.length,
    totalRevenue,
    retail: split((o) => !isWholesaleBill(o)),
    wholesale: split(isWholesaleBill),
    gst: split(isGstBill),
    nonGst: split((o) => !isGstBill(o)),
    gstCollected: r2(bills.reduce((s, o) => s + billGst(o), 0)),
    online: split((o) => o.source === 'ONLINE'),
    offline: split((o) => o.source === 'OFFLINE'),
    itemsSold: Math.round(bills.reduce((s, o) => s + itemsQty(o), 0) * 1000) / 1000,
    itemSales,
    topItems,
    topProduct: topItems[0]?.name || 'None',
    payTotals,
    trend: buildTrend(bills, period, from, to, now),
    weekday: weekday.map(r2),
    maxWeekday: Math.max(...weekday, 1),
    today: {
      orders: todayOrders,
      revenue: revenueOf(todayOrders),
      count: todayOrders.length,
      online: { revenue: revenueOf(todayOnline), count: todayOnline.length },
      offline: { revenue: revenueOf(todayOffline), count: todayOffline.length },
      itemsSold: Math.round(todayOrders.reduce((s, o) => s + itemsQty(o), 0) * 1000) / 1000,
      topItems: top5(sumItems(todayOrders)),
    },
  };
}
