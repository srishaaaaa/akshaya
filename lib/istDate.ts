// Dates for the shop, which is in India. `new Date().toISOString()` gives the UTC date, so between
// midnight and 5:30 AM IST it is still "yesterday" there; that made the bill date show the previous
// day. Every "today" for bills, quotations and filters goes through these helpers instead.
// No imports, so it runs in the browser, on the server and in unit tests alike.

export const SHOP_TIME_ZONE = 'Asia/Kolkata';

const partsOf = (d: Date) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: SHOP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return { y: get('year'), m: get('month'), d: get('day'), hh: get('hour'), mm: get('minute'), ss: get('second') };
};

/** Today's date in India as "YYYY-MM-DD" (whatever the device's own time zone is). */
export function todayIST(now: Date = new Date()): string {
  const p = partsOf(now);
  return `${p.y}-${p.m}-${p.d}`;
}

/** The current time in India as "HH:MM:SS". */
export function timeIST(now: Date = new Date()): string {
  const p = partsOf(now);
  return `${p.hh}:${p.mm}:${p.ss}`;
}

/** A local calendar date (a Date built from y/m/d on this device) as "YYYY-MM-DD", without a UTC shift. */
export function localIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * The moment to save for a bill dated `isoDate` (YYYY-MM-DD, an Indian date): that date at the current
 * Indian time, as a UTC ISO string. Falls back to now when the date is missing or invalid.
 */
export function billTimestampIST(isoDate: string | null | undefined, now: Date = new Date()): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return now.toISOString();
  const t = new Date(`${isoDate}T${timeIST(now)}+05:30`);
  return Number.isNaN(t.getTime()) ? now.toISOString() : t.toISOString();
}

/** "YYYY-MM-DD" plus a number of days (calendar arithmetic, no time zone involved). */
export function addDaysIsoDate(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}
