/** The period filter shared by Advance Orders, Quotations, Order History and Analytics. */
export type PeriodKey = "all" | "today" | "week" | "month" | "year" | "custom";

export const PERIOD_OPTIONS: readonly (readonly [Exclude<PeriodKey, "custom">, string])[] = [
  ["all", "All Time"],
  ["today", "Today"],
  ["week", "This Week"],
  ["month", "This Month"],
  ["year", "This Year"],
];

export const isDateInPeriod = (
  dateStr: string,
  period: PeriodKey,
  startStr: string,
  endStr: string,
): boolean => {
  const now = new Date();
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return false;
  if (period === "all") return true;
  if (period === "today")
    return (
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear()
    );
  if (period === "week") {
    const start = new Date(now);
    const dow = start.getDay();
    start.setDate(start.getDate() + (dow === 0 ? -6 : 1 - dow)); // Monday start
    start.setHours(0, 0, 0, 0);
    return d >= start;
  }
  if (period === "month")
    return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  if (period === "year") return d.getFullYear() === now.getFullYear();
  // custom range
  const t = d.getTime();
  const s = startStr ? new Date(startStr) : null;
  if (s) s.setHours(0, 0, 0, 0);
  const e = endStr ? new Date(endStr) : null;
  if (e) e.setHours(23, 59, 59, 999);
  if (s && e) return t >= s.getTime() && t <= e.getTime();
  if (s) return t >= s.getTime();
  if (e) return t <= e.getTime();
  return true;
};
