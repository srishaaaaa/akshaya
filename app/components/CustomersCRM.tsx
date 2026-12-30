"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Cake,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  IndianRupee,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Plus,
  Receipt,
  Search,
  Users,
  Wallet,
  X,
} from "lucide-react";
import CustomerRatesEditor, { groupRateProducts, type RateProduct } from "./CustomerRatesEditor";
import type { CustomerRate, SaleChannel } from "@/app/pos/customerRateActions";
import { getCustomerProfile, saveCustomerBirthday } from "@/app/pos/birthdayActions";
import { getOrderTotals } from "@/lib/orderTotals";
import { paymentModeLabel } from "@/lib/paymentRows";
import { buildXlsx, buildXlsxMulti, type XlsxCell } from "@/lib/xlsx";
import { isGstBill } from "@/lib/analytics";
import { isDateInPeriod, PERIOD_OPTIONS, type PeriodKey } from "@/lib/period";
import PeriodFilterBar from "@/app/components/PeriodFilterBar";
import GstFilter, { type GstFilterValue } from "@/app/components/GstFilter";

const phoneKey = (phone: string) => (phone || "").replace(/\D/g, "").slice(-10);
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const r3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;
const inr = (n: number) => `₹${r2(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const kgText = (n: number) => `${r3(n).toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg`;
const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const fmtDateTime = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—";
const daysBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000);

type Line = { name: string; desc: string; kg: number; rate: number; amount: number; productId: string };

type Bill = {
  id: string;
  invoice: string;
  date: string;
  kind: "bill" | "advance";
  lines: Line[];
  kg: number;
  subtotal: number;
  discount: number;
  couponDiscount: number;
  coupon: string;
  gst: number;
  gstRate: number;
  /** A bill with GST on it (the GST / Non-GST filters). */
  gstBill: boolean;
  delivery: number;
  total: number;
  paid: number;
  balance: number;
  mode: string;
  status: "Paid" | "Credit due" | "Credit paid" | "Advance open" | "Advance ready" | "Advance billed" | "Cancelled";
  dueDate: string;
  settledAt: string;
  notes: string;
  fromAdvance: string;
};

type Customer = {
  phone: string;
  name: string;
  address: string;
  partyGst: string;
  bills: Bill[];
  billed: number;
  paid: number;
  outstanding: number;
  advanceHeld: number;
  saved: number;
  kg: number;
  lastAt: string;
  firstAt: string;
};

const isCreditBill = (o: any) =>
  Boolean(o.is_credit || String(o.payment_mode || o.paymentMode || "").toUpperCase() === "CREDIT");
const isOpenCredit = (o: any) =>
  isCreditBill(o) && o.credit_status !== "paid" && String(o.status || "").toUpperCase() !== "COMPLETED";

const linesOf = (items: any[]): Line[] =>
  (items || []).map((it: any) => {
    const kg = Number(it.qty ?? it.quantity) || 0;
    const rate = Number(it.price ?? it.snapshot_price ?? it.unit_price) || 0;
    return {
      name: String(it.name || it.snapshot_name || it.product_name || "Item"),
      desc: String(it.desc || it.snapshot_desc || ""),
      kg,
      rate,
      amount: r2(kg * rate),
      productId: String(it.stock_item_id || it.product_id || ""),
    };
  });

const STATUS_STYLE: Record<Bill["status"], string> = {
  Paid: "bg-emerald-50 text-emerald-700",
  "Credit paid": "bg-emerald-50 text-emerald-700",
  "Credit due": "bg-rose-50 text-rose-700",
  "Advance open": "bg-amber-50 text-amber-800",
  "Advance ready": "bg-sky-50 text-sky-800",
  "Advance billed": "bg-[#E6EEFD] text-[#1E3A8A]",
  Cancelled: "bg-black/5 text-black/50",
};

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Tab = "dashboard" | "bills" | "products" | "advances" | "credit" | "rates";
type Status = "all" | "due" | "advance" | "rates" | "gst" | "inactive" | "new";
type BillType = "all" | "sale" | "paid" | "credit" | "due" | "creditpaid" | "advance" | "openadvance" | "discount";
type Tier = "top" | "regular" | "new" | "occasional" | "lapsed" | "none";
type CustGst = "ALL" | "GST" | "NONGST";

const TIER_META: Record<Tier, { label: string; cls: string; hint: string }> = {
  top: { label: "Top customer", cls: "bg-amber-100 text-amber-900 border-amber-300", hint: "Among the top 20% by amount billed (2 or more bills)" },
  regular: { label: "Regular", cls: "bg-[#E6EEFD] text-[#1E3A8A] border-[#BFD0FA]", hint: "5 or more bills and bought in the last 60 days" },
  new: { label: "New", cls: "bg-emerald-50 text-emerald-800 border-emerald-200", hint: "First bill within the last 30 days" },
  occasional: { label: "Occasional", cls: "bg-black/[0.04] text-black/70 border-black/10", hint: "A few bills, bought in the last 60 days" },
  lapsed: { label: "Inactive 60+ days", cls: "bg-rose-50 text-rose-700 border-rose-200", hint: "No bill in the last 60 days" },
  none: { label: "No bills yet", cls: "bg-black/[0.03] text-black/45 border-black/10", hint: "Only a special rate or profile so far" },
};

const BILL_TYPES: [BillType, string][] = [
  ["all", "All bills & advances"],
  ["sale", "Sales bills"],
  ["paid", "Paid bills"],
  ["credit", "Credit bills (all)"],
  ["due", "Credit due"],
  ["creditpaid", "Credit settled"],
  ["advance", "Advance orders (all)"],
  ["openadvance", "Open advances"],
  ["discount", "Bills with discount"],
];

const LIMITS: [number, string][] = [
  [5, "Last 5 bills"],
  [10, "Last 10 bills"],
  [15, "Last 15 bills"],
  [25, "Last 25 bills"],
  [50, "Last 50 bills"],
  [100, "Last 100 bills"],
  [0, "All bills"],
];

const saleCount = (c: Customer) => c.bills.filter((b) => b.kind === "bill" && b.status !== "Cancelled").length;
const isLiveSale = (b: Bill) => b.kind === "bill" && b.status !== "Cancelled";
const isOpenAdvance = (b: Bill) => b.status === "Advance open" || b.status === "Advance ready";
const monthKey = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthLabel = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
};
const periodLabel = (period: PeriodKey, from: string, to: string) => {
  if (period === "custom") return from || to ? `${from ? fmtDate(from) : "start"} – ${to ? fmtDate(to) : "today"}` : "All time";
  return (PERIOD_OPTIONS.find(([k]) => k === period)?.[1] as string) || "All time";
};

function TierBadge({ tier }: { tier: Tier }) {
  const t = TIER_META[tier];
  return (
    <span title={t.hint} className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${t.cls}`}>
      {t.label}
    </span>
  );
}

function Flag({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${cls}`}>{children}</span>;
}

export default function CustomersCRM({
  channel,
  orders,
  advanceOrders,
  products,
  rates,
  onRatesChange,
  onViewInvoice,
  onNewBill,
}: {
  channel: SaleChannel;
  orders: any[];
  advanceOrders: any[];
  products: RateProduct[];
  rates: CustomerRate[];
  onRatesChange: (next: CustomerRate[]) => void;
  onViewInvoice: (invoiceId: string) => void;
  onNewBill: (c: { name: string; phone: string; address: string; partyGst: string }) => void;
}) {
  // Customer list
  // Separate search boxes: name, mobile, bill no., GST no.
  const [nameQ, setNameQ] = useState("");
  const [phoneQ, setPhoneQ] = useState("");
  const [billQ, setBillQ] = useState("");
  const [gstQ, setGstQ] = useState("");
  const [sortBy, setSortBy] = useState<"recent" | "billed" | "outstanding" | "kg" | "bills" | "name" | "oldest">("recent");
  const [status, setStatus] = useState<Status>("all");
  const [tierFilter, setTierFilter] = useState<"all" | Tier>("all");
  const [custGst, setCustGst] = useState<CustGst>("ALL");
  const [period, setPeriod] = useState<PeriodKey>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [productFilter, setProductFilter] = useState("");
  const [minBilled, setMinBilled] = useState("");
  // One customer
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [openBill, setOpenBill] = useState<string | null>(null);
  const [billQuery, setBillQuery] = useState("");
  const [cPeriod, setCPeriod] = useState<PeriodKey>("all");
  const [cFrom, setCFrom] = useState("");
  const [cTo, setCTo] = useState("");
  const [billType, setBillType] = useState<BillType>("all");
  const [billGst, setBillGst] = useState<GstFilterValue>("ALL");
  const [billLimit, setBillLimit] = useState<number>(15);
  const [birthday, setBirthday] = useState<string>("");
  const [birthdayDraft, setBirthdayDraft] = useState<string>("");
  const [birthdayMsg, setBirthdayMsg] = useState<string>("");

  const customers = useMemo<Customer[]>(() => {
    const map = new Map<string, Customer>();
    const touch = (raw: any, bill: Bill | null) => {
      const phone = phoneKey(raw.customerPhone || raw.customer_phone || raw.phone || "");
      if (phone.length !== 10) return;
      const at = String(raw.createdAt || raw.created_at || raw.bill_date || "");
      let c = map.get(phone);
      if (!c) {
        c = { phone, name: "", address: "", partyGst: "", bills: [], billed: 0, paid: 0, outstanding: 0, advanceHeld: 0, saved: 0, kg: 0, lastAt: at, firstAt: at };
        map.set(phone, c);
      }
      const newest = !c.lastAt || at >= c.lastAt;
      const name = String(raw.customerName || raw.customer_name || "").trim();
      if (name && name !== "Guest" && name !== "Counter Customer" && (newest || !c.name)) c.name = name;
      const address = String(raw.customerAddress || raw.customer_address || "").trim();
      if (address && (newest || !c.address)) c.address = address;
      const gst = String(raw.party_gst_no || raw.customer_gstin || "").trim();
      if (gst && (newest || !c.partyGst)) c.partyGst = gst;
      if (newest) c.lastAt = at;
      if (!c.firstAt || at < c.firstAt) c.firstAt = at;
      if (!bill) return;
      c.bills.push(bill);
      if (bill.status === "Cancelled") return;
      if (bill.kind === "bill") {
        c.billed += bill.total;
        c.kg += bill.kg;
        c.paid += bill.paid;
        c.outstanding += bill.balance;
        c.saved += bill.discount;
      } else if (bill.status !== "Advance billed") {
        c.advanceHeld += bill.paid;
      }
    };

    const finalizedAdvances = new Set<string>();
    for (const o of orders) {
      const inv = String(o.invoice_no || o.invoiceNo || o.id || "");
      // Advance receipts are shown from the advance list below.
      if (o.is_advance || /^DEP-/i.test(inv)) continue;
      if (o.reference_number) finalizedAdvances.add(String(o.reference_number));
      const t = getOrderTotals(o);
      const credit = isCreditBill(o);
      const open = isOpenCredit(o);
      const lines = linesOf(o.items);
      touch(o, {
        id: String(o.id),
        invoice: inv,
        date: String(o.createdAt || o.created_at || ""),
        kind: "bill",
        lines,
        kg: lines.reduce((n, l) => n + l.kg, 0),
        subtotal: t.subtotal,
        discount: t.discount,
        couponDiscount: t.couponDiscount,
        coupon: String(o.coupon_code || o.couponCode || ""),
        gst: t.gstAmount,
        gstRate: t.isGst ? t.gstRate : 0,
        gstBill: isGstBill(o),
        delivery: t.delivery,
        total: t.grandTotal,
        paid: open ? r2(t.grandTotal - t.balance) : t.grandTotal,
        balance: open ? t.balance : 0,
        mode: paymentModeLabel(o),
        status: open ? "Credit due" : credit ? "Credit paid" : "Paid",
        dueDate: String(o.credit_due_date || o.due_date || ""),
        settledAt: String(o.credit_paid_at || ""),
        notes: String(o.notes || o.remarks || ""),
        fromAdvance: String(o.reference_number || ""),
      });
    }
    for (const a of advanceOrders) {
      const st = String(a.status || "").toUpperCase();
      const billed = st === "COMPLETED" || finalizedAdvances.has(String(a.id)) || Boolean(a.finalized_order_id);
      const t = getOrderTotals(a);
      const lines = linesOf(a.items);
      const deposit = Number(a.deposit_amount ?? a.amount_paid) || r2(t.grandTotal - t.balance);
      touch(a, {
        id: String(a.id),
        invoice: String(a.id),
        date: String(a.created_at || ""),
        kind: "advance",
        lines,
        kg: lines.reduce((n, l) => n + l.kg, 0),
        subtotal: t.subtotal,
        discount: t.discount,
        couponDiscount: t.couponDiscount,
        coupon: "",
        gst: t.gstAmount,
        gstRate: t.isGst ? t.gstRate : 0,
        gstBill: isGstBill(a),
        delivery: t.delivery,
        total: t.grandTotal,
        paid: deposit,
        balance: st === "CANCELLED" || billed ? 0 : r2(Math.max(0, t.grandTotal - deposit)),
        mode: String(a.deposit_payment_mode || paymentModeLabel(a) || ""),
        status: st === "CANCELLED" ? "Cancelled" : billed ? "Advance billed" : st === "READY" ? "Advance ready" : "Advance open",
        dueDate: String(a.delivery_date || ""),
        settledAt: String(a.finalized_at || a.cancelled_at || ""),
        notes: String(a.notes || ""),
        fromAdvance: String(a.finalized_order_id || ""),
      });
    }
    // Customers who only have a special rate still belong in the book.
    for (const r of rates) {
      if (r.sale_channel !== channel) continue;
      const c = map.get(r.phone);
      if (c) {
        if (!c.name && r.customer_name) c.name = r.customer_name;
      } else {
        map.set(r.phone, { phone: r.phone, name: r.customer_name || "", address: "", partyGst: "", bills: [], billed: 0, paid: 0, outstanding: 0, advanceHeld: 0, saved: 0, kg: 0, lastAt: "", firstAt: "" });
      }
    }
    for (const c of map.values()) c.bills.sort((a, b) => (a.date < b.date ? 1 : -1));
    return [...map.values()];
  }, [orders, advanceOrders, rates, channel]);

  const rateCount = (phone: string) => rates.filter((r) => r.sale_channel === channel && r.phone === phone).length;
  const openAdvances = (c: Customer) => c.bills.filter((b) => b.kind === "advance" && isOpenAdvance(b)).length;

  // Customer type: what kind of buyer each person is, from their own bills.
  const tiers = useMemo(() => {
    const now = Date.now();
    const buyers = customers.filter((c) => c.billed > 0).sort((a, b) => b.billed - a.billed);
    const topN = Math.max(1, Math.ceil(buyers.length * 0.2));
    const top = new Set(buyers.slice(0, topN).filter((c) => saleCount(c) >= 2).map((c) => c.phone));
    const m = new Map<string, Tier>();
    for (const c of customers) {
      const n = saleCount(c);
      const sinceLast = c.lastAt ? (now - Date.parse(c.lastAt)) / 86400000 : Infinity;
      const sinceFirst = c.firstAt ? (now - Date.parse(c.firstAt)) / 86400000 : Infinity;
      let t: Tier;
      if (n === 0) t = "none";
      else if (sinceLast > 60) t = "lapsed";
      else if (top.has(c.phone)) t = "top";
      else if (sinceFirst <= 30) t = "new";
      else if (n >= 5) t = "regular";
      else t = "occasional";
      m.set(c.phone, t);
    }
    return m;
  }, [customers]);
  const tierOf = (c: Customer): Tier => tiers.get(c.phone) || "none";

  // Figures inside the chosen period (all time when no period is picked).
  const inListPeriod = (b: Bill) => period === "all" || isDateInPeriod(b.date, period, fromDate, toDate);
  const statsOf = (c: Customer) => {
    const bills = c.bills.filter((b) => isLiveSale(b) && inListPeriod(b));
    return {
      bills: bills.length,
      billed: bills.reduce((n, b) => n + b.total, 0),
      kg: bills.reduce((n, b) => n + b.kg, 0),
      gstBills: bills.filter((b) => b.gstBill).length,
      nonGstBills: bills.filter((b) => !b.gstBill).length,
    };
  };

  const list = useMemo(() => {
    const nq = nameQ.trim().toLowerCase();
    const pq = phoneQ.replace(/\D/g, "");
    const bq = billQ.trim().replace(/^#/, "").toLowerCase();
    const gq = gstQ.trim().toLowerCase();
    const min = Number(minBilled) || 0;
    const now = Date.now();
    const filtered = customers.filter((c) => {
      if (status === "due" && c.outstanding <= 0) return false;
      if (status === "advance" && openAdvances(c) === 0) return false;
      if (status === "rates" && rateCount(c.phone) === 0) return false;
      if (status === "gst" && !c.partyGst) return false;
      if (status === "inactive" && (!c.lastAt || now - new Date(c.lastAt).getTime() < 30 * 86400000)) return false;
      if (status === "new" && (!c.firstAt || now - new Date(c.firstAt).getTime() > 30 * 86400000)) return false;
      if (tierFilter !== "all" && tierOf(c) !== tierFilter) return false;
      const st = statsOf(c);
      if (min > 0 && st.billed < min) return false;
      if (custGst === "GST" && st.gstBills === 0) return false;
      if (custGst === "NONGST" && st.nonGstBills === 0) return false;
      if (period !== "all" || productFilter) {
        const hit = c.bills.some(
          (b) => b.status !== "Cancelled" && inListPeriod(b) && (!productFilter || b.lines.some((l) => l.productId === productFilter)),
        );
        if (!hit) return false;
      }
      if (nq && !c.name.toLowerCase().includes(nq) && !c.address.toLowerCase().includes(nq)) return false;
      if (pq && !c.phone.includes(pq)) return false;
      if (bq && !c.bills.some((b) => b.invoice.toLowerCase().includes(bq))) return false;
      if (gq && !c.partyGst.toLowerCase().includes(gq)) return false;
      return true;
    });
    const withStats = filtered.map((c) => ({ c, st: statsOf(c) }));
    if (sortBy === "billed") withStats.sort((a, b) => b.st.billed - a.st.billed);
    else if (sortBy === "outstanding") withStats.sort((a, b) => b.c.outstanding - a.c.outstanding);
    else if (sortBy === "kg") withStats.sort((a, b) => b.st.kg - a.st.kg);
    else if (sortBy === "bills") withStats.sort((a, b) => b.st.bills - a.st.bills);
    else if (sortBy === "name") withStats.sort((a, b) => (a.c.name || a.c.phone).localeCompare(b.c.name || b.c.phone));
    else if (sortBy === "oldest") withStats.sort((a, b) => (a.c.lastAt > b.c.lastAt ? 1 : -1));
    else withStats.sort((a, b) => (a.c.lastAt < b.c.lastAt ? 1 : -1));
    return withStats;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, nameQ, phoneQ, billQ, gstQ, sortBy, status, tierFilter, custGst, period, fromDate, toDate, productFilter, minBilled, rates, tiers]);

  const filtersOn = Boolean(nameQ || phoneQ || billQ || gstQ || status !== "all" || tierFilter !== "all" || custGst !== "ALL" || period !== "all" || productFilter || minBilled);
  const clearFilters = () => {
    setNameQ("");
    setPhoneQ("");
    setBillQ("");
    setGstQ("");
    setStatus("all");
    setTierFilter("all");
    setCustGst("ALL");
    setPeriod("all");
    setFromDate("");
    setToDate("");
    setProductFilter("");
    setMinBilled("");
  };

  const counts = useMemo(() => {
    const now = Date.now();
    return {
      all: customers.length,
      due: customers.filter((c) => c.outstanding > 0).length,
      advance: customers.filter((c) => openAdvances(c) > 0).length,
      rates: customers.filter((c) => rateCount(c.phone) > 0).length,
      gst: customers.filter((c) => c.partyGst).length,
      inactive: customers.filter((c) => c.lastAt && now - new Date(c.lastAt).getTime() >= 30 * 86400000).length,
      new: customers.filter((c) => c.firstAt && now - new Date(c.firstAt).getTime() <= 30 * 86400000).length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, rates]);

  const tierCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of customers) m[tierOf(c)] = (m[tierOf(c)] || 0) + 1;
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, tiers]);

  const totals = useMemo(
    () => ({
      count: list.length,
      bills: list.reduce((n, x) => n + x.st.bills, 0),
      billed: list.reduce((n, x) => n + x.st.billed, 0),
      outstanding: list.reduce((n, x) => n + x.c.outstanding, 0),
      advanceHeld: list.reduce((n, x) => n + x.c.advanceHeld, 0),
      kg: list.reduce((n, x) => n + x.st.kg, 0),
    }),
    [list],
  );

  const selected = selectedPhone ? customers.find((c) => c.phone === selectedPhone) || null : null;

  // Anniversary comes from the shared customer profile.
  useEffect(() => {
    setBirthday("");
    setBirthdayDraft("");
    setBirthdayMsg("");
    if (!selectedPhone) return;
    let live = true;
    getCustomerProfile(selectedPhone).then((p) => {
      if (!live) return;
      const d = p?.birth_date ? String(p.birth_date).slice(0, 10) : "";
      setBirthday(d);
      setBirthdayDraft(d);
    });
    return () => {
      live = false;
    };
  }, [selectedPhone]);

  /** Opens a customer's dashboard: same period as the list, bills filtered to `preset` when given. */
  const openCustomer = (phone: string, preset: BillType = "all") => {
    setSelectedPhone(phone);
    setTab(preset === "all" ? "dashboard" : "bills");
    setOpenBill(null);
    setBillQuery("");
    setBillType(preset);
    setBillGst(custGst);
    setBillLimit(15);
    setCPeriod(period);
    setCFrom(fromDate);
    setCTo(toDate);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const tile = (Icon: React.ElementType, title: string, value: string, tone = "", onClick?: () => void, active = false, sub?: string) => {
    const body = (
      <>
        <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-black/55">
          <Icon className="h-3.5 w-3.5 text-shop" />
          {title}
        </div>
        <div className={`mt-1 text-lg font-black tabular-nums ${tone || "text-black"}`}>{value}</div>
        {sub && <div className="mt-0.5 text-[10px] font-semibold text-black/45">{sub}</div>}
      </>
    );
    const base = "rounded-xl border bg-white p-4 shadow-sm text-left";
    return onClick ? (
      <button
        type="button"
        onClick={onClick}
        title="Show these bills"
        className={`${base} cursor-pointer transition-colors hover:border-[#2F6FED] hover:bg-[#F7F9FE] ${active ? "border-[#002A9A] ring-2 ring-[#002A9A]/15" : "border-black/10"}`}
      >
        {body}
      </button>
    ) : (
      <div className={`${base} border-black/10`}>{body}</div>
    );
  };

  const control =
    "rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-bold outline-none focus:border-[#2F6FED]";
  const fieldLabel = "mb-1.5 block whitespace-nowrap text-[9px] font-black uppercase tracking-wider text-black";

  const exportAll = () => {
    const rows: XlsxCell[][] = list.map(({ c, st }, i) => [
      i + 1,
      c.name || "",
      `+91 ${c.phone}`,
      TIER_META[tierOf(c)].label,
      c.address,
      c.partyGst,
      st.bills,
      r3(st.kg),
      r2(st.billed),
      r2(c.paid),
      r2(c.outstanding),
      openAdvances(c),
      r2(c.advanceHeld),
      rateCount(c.phone),
      fmtDate(c.firstAt),
      fmtDate(c.lastAt),
    ]);
    const pl = period === "all" ? "" : ` (${periodLabel(period, fromDate, toDate)})`;
    downloadBlob(
      buildXlsx({
        sheetName: "Customers",
        headers: ["#", "Name", "Mobile", "Customer Type", "Address", "Party GST No.", `Bills${pl}`, `Kg Bought${pl}`, `Billed (₹)${pl}`, "Paid (₹)", "Outstanding (₹)", "Open Advances", "Advance Held (₹)", "Special Rates", "Customer Since", "Last Bill"],
        rows,
        widths: [5, 24, 16, 16, 30, 18, 9, 12, 15, 13, 15, 13, 15, 12, 14, 14],
      }),
      `akshaya-customers.xlsx`,
    );
  };

  if (selected) {
    const tier = tierOf(selected);
    const bq = billQuery.trim().toLowerCase();
    const matchSearch = (b: Bill) =>
      !bq || b.invoice.toLowerCase().includes(bq) || b.lines.some((l) => l.name.toLowerCase().includes(bq)) || b.mode.toLowerCase().includes(bq);
    const inCPeriod = (b: Bill) => cPeriod === "all" || isDateInPeriod(b.date, cPeriod, cFrom, cTo);
    const matchGst = (b: Bill) => billGst === "ALL" || b.gstBill === (billGst === "GST");
    const matchType = (b: Bill, t: BillType = billType) => {
      switch (t) {
        case "sale": return b.kind === "bill";
        case "paid": return b.kind === "bill" && (b.status === "Paid" || b.status === "Credit paid");
        case "credit": return b.status === "Credit due" || b.status === "Credit paid";
        case "due": return b.status === "Credit due";
        case "creditpaid": return b.status === "Credit paid";
        case "advance": return b.kind === "advance";
        case "openadvance": return isOpenAdvance(b);
        case "discount": return b.discount > 0;
        default: return true;
      }
    };

    const periodBills = selected.bills.filter(inCPeriod);
    const liveSales = selected.bills.filter(isLiveSale);
    const pSales = periodBills.filter(isLiveSale);
    const pAdvances = periodBills.filter((b) => b.kind === "advance");
    const pCredits = periodBills.filter((b) => b.status === "Credit due" || b.status === "Credit paid");
    const myRates = rates.filter((r) => r.sale_channel === channel && r.phone === selected.phone);
    const sum = (bs: Bill[], f: (b: Bill) => number) => bs.reduce((n, b) => n + f(b), 0);
    const p = {
      bills: pSales.length,
      billed: sum(pSales, (b) => b.total),
      paid: sum(pSales, (b) => b.paid),
      outstanding: sum(pSales, (b) => b.balance),
      advanceHeld: sum(pAdvances.filter(isOpenAdvance), (b) => b.paid),
      openAdvances: pAdvances.filter(isOpenAdvance).length,
      kg: sum(pSales, (b) => b.kg),
      saved: sum(pSales, (b) => b.discount),
      gstBills: pSales.filter((b) => b.gstBill).length,
      creditDue: pSales.filter((b) => b.status === "Credit due").length,
    };
    const avgBill = p.bills ? p.billed / p.bills : 0;
    const dates = liveSales.map((b) => b.date).filter(Boolean).sort();
    const avgGap = dates.length > 1 ? Math.round(daysBetween(dates[0], dates[dates.length - 1]) / (dates.length - 1)) : 0;
    const sinceLast = selected.lastAt ? daysBetween(selected.lastAt, new Date().toISOString()) : 0;
    const pl = periodLabel(cPeriod, cFrom, cTo);

    // Product-wise totals from the sales in the period.
    const productMap = new Map<string, { name: string; kg: number; amount: number; bills: number; last: string; lastRate: number }>();
    for (const b of pSales) {
      for (const l of b.lines) {
        const key = l.productId || l.name.toLowerCase();
        const e = productMap.get(key) || { name: l.name, kg: 0, amount: 0, bills: 0, last: "", lastRate: 0 };
        e.kg += l.kg;
        e.amount += l.amount;
        e.bills += 1;
        if (!e.last || b.date >= e.last) {
          e.last = b.date;
          e.lastRate = l.rate;
        }
        productMap.set(key, e);
      }
    }
    const productRows = [...productMap.values()].sort((a, b) => b.amount - a.amount);

    // Payment modes across sales and advance deposits in the period.
    const modeMap = new Map<string, { count: number; amount: number }>();
    for (const b of periodBills) {
      if (b.status === "Cancelled" || b.paid <= 0) continue;
      const m = (b.mode || "CASH").toUpperCase();
      const e = modeMap.get(m) || { count: 0, amount: 0 };
      e.count += 1;
      e.amount += b.paid;
      modeMap.set(m, e);
    }
    const coupons = pSales.filter((b) => b.coupon);

    // Month by month (all time, newest first): press a month to see its bills.
    const months = new Map<string, { bills: number; kg: number; amount: number }>();
    for (const b of liveSales) {
      const k = monthKey(b.date);
      if (!k) continue;
      const e = months.get(k) || { bills: 0, kg: 0, amount: 0 };
      e.bills += 1;
      e.kg += b.kg;
      e.amount += b.total;
      months.set(k, e);
    }
    const monthRows = [...months.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 12);
    const monthMax = Math.max(1, ...monthRows.map(([, m]) => m.amount));
    const showMonth = (key: string) => {
      const [y, m] = key.split("-").map(Number);
      const last = new Date(y, m, 0).getDate();
      setCPeriod("custom");
      setCFrom(`${key}-01`);
      setCTo(`${key}-${String(last).padStart(2, "0")}`);
      setBillType("all");
      setTab("bills");
    };
    const monthActive = (key: string) => cPeriod === "custom" && cFrom === `${key}-01`;

    // The bills under the dashboard: period, type, GST, search, then "last N".
    const filteredBills = periodBills.filter((b) => matchType(b) && matchGst(b) && matchSearch(b));
    const shownBills = billLimit > 0 ? filteredBills.slice(0, billLimit) : filteredBills;
    const shownTotal = sum(shownBills.filter((b) => b.status !== "Cancelled"), (b) => b.total);
    const shownKg = sum(shownBills.filter((b) => b.status !== "Cancelled"), (b) => b.kg);
    const scrollToBills = () => setTimeout(() => document.getElementById("crm-bills")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
    const showBills = (t: BillType) => {
      setBillType(t);
      setBillLimit(0);
      setTab("bills");
      scrollToBills();
    };

    const exportStatement = () => {
      const billRows: XlsxCell[][] = filteredBills.map((b, i) => [
        i + 1,
        b.invoice,
        fmtDateTime(b.date),
        b.kind === "advance" ? "Advance" : "Sale",
        b.gstBill ? "GST" : "Non-GST",
        b.lines.map((l) => `${l.name} ${r3(l.kg)}kg @ ₹${r2(l.rate)}`).join("; "),
        r3(b.kg),
        r2(b.subtotal),
        r2(b.discount),
        b.coupon,
        r2(b.gst),
        r2(b.delivery),
        r2(b.total),
        r2(b.paid),
        r2(b.balance),
        b.mode,
        b.status,
        b.dueDate ? fmtDate(b.dueDate) : "",
      ]);
      const lineRows: XlsxCell[][] = [];
      for (const b of filteredBills) {
        for (const l of b.lines) lineRows.push([b.invoice, fmtDate(b.date), b.status, l.name, l.desc, r3(l.kg), r2(l.rate), r2(l.amount)]);
      }
      downloadBlob(
        buildXlsxMulti([
          {
            sheetName: "Summary",
            headers: ["Detail", "Value"],
            rows: [
              ["Customer", selected.name || "Unnamed customer"],
              ["Mobile", `+91 ${selected.phone}`],
              ["Customer type", TIER_META[tier].label],
              ["Address", selected.address],
              ["Party GST No.", selected.partyGst],
              ["Anniversary", birthday ? fmtDate(birthday) : ""],
              ["Customer since", fmtDate(selected.firstAt)],
              ["Last bill", fmtDate(selected.lastAt)],
              ["Period", pl],
              ["Bills", p.bills],
              ["Kg bought", r3(p.kg)],
              ["Total billed (₹)", r2(p.billed)],
              ["Paid (₹)", r2(p.paid)],
              ["Outstanding (₹)", r2(p.outstanding)],
              ["Advance held (₹)", r2(p.advanceHeld)],
              ["Discounts given (₹)", r2(p.saved)],
            ],
            widths: [22, 40],
          },
          {
            sheetName: "Bills",
            headers: ["#", "Bill No.", "Date", "Type", "GST", "Items", "Kg", "Subtotal (₹)", "Discount (₹)", "Coupon", "GST (₹)", "Delivery (₹)", "Total (₹)", "Paid (₹)", "Balance (₹)", "Payment", "Status", "Due / Delivery"],
            rows: billRows,
            widths: [5, 16, 18, 9, 9, 50, 9, 12, 12, 12, 10, 11, 12, 12, 12, 16, 14, 14],
          },
          {
            sheetName: "Items",
            headers: ["Bill No.", "Date", "Status", "Product", "Note", "Kg", "Rate / Kg (₹)", "Amount (₹)"],
            rows: lineRows,
            widths: [16, 14, 14, 30, 20, 9, 13, 13],
          },
          {
            sheetName: "Products",
            headers: ["Product", "Kg Bought", "Amount (₹)", "Times Bought", "Last Rate / Kg (₹)", "Last Bought"],
            rows: productRows.map((x) => [x.name, r3(x.kg), r2(x.amount), x.bills, r2(x.lastRate), fmtDate(x.last)]),
            widths: [30, 12, 14, 13, 16, 14],
          },
        ]),
        `akshaya-${selected.phone}-statement.xlsx`,
      );
    };

    const saveBirthday = async () => {
      if (!birthdayDraft) return;
      const res = await saveCustomerBirthday({ phone: selected.phone, name: selected.name, birthDate: birthdayDraft });
      if (res.success) {
        setBirthday(birthdayDraft);
        setBirthdayMsg("Saved");
      } else {
        setBirthdayMsg(res.error || "Could not save");
      }
    };

    const searchBox = (
      <label className="block">
        <span className={fieldLabel}>Search bills</span>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/40" />
          <input
            className="w-full rounded-xl border border-black/10 bg-white py-2.5 pl-8 pr-3 text-xs font-semibold outline-none focus:border-[#2F6FED]"
            placeholder="Bill no., product or payment"
            value={billQuery}
            onChange={(e) => setBillQuery(e.target.value)}
          />
        </div>
      </label>
    );

    /** The invoice to open for a row: a sale its own number; an advance its final bill once billed, else its own INV number. */
    const invoiceNoOf = (b: Bill) => (b.kind === "advance" ? b.fromAdvance || b.invoice || b.id : b.invoice || b.id).replace(/^#/, "");

    /** Every line, weight, rate and the money summary of one bill (opened from the list). */
    const billDetail = (b: Bill) => (
      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="overflow-x-auto rounded-xl border border-black/10 bg-white">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-black/10 bg-black/[0.02] text-left text-[10px] font-black uppercase tracking-wider text-black/50">
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 text-right">Weight (kg)</th>
                <th className="px-3 py-2 text-right">Rate / kg</th>
                <th className="px-3 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {b.lines.map((l, i) => (
                <tr key={i}>
                  <td className="px-3 py-2">
                    <span className="font-bold">{l.name}</span>
                    {l.desc && <span className="text-black/50"> · {l.desc}</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{r3(l.kg).toFixed(3)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{inr(l.rate)}</td>
                  <td className="px-3 py-2 text-right font-bold tabular-nums">{inr(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="space-y-1.5 rounded-xl border border-black/10 bg-white p-3 text-xs">
          {[
            ["Date & time", fmtDateTime(b.date)],
            ["Subtotal", inr(b.subtotal)],
            ...(b.discount > 0 ? [["Discount", `− ${inr(b.discount)}`]] : []),
            ...(b.coupon ? [["Coupon", `${b.coupon}${b.couponDiscount > 0 ? ` (− ${inr(b.couponDiscount)})` : ""}`]] : []),
            ...(b.gst > 0 ? [[`GST ${b.gstRate}%`, inr(b.gst)]] : []),
            ...(b.delivery > 0 ? [["Delivery", inr(b.delivery)]] : []),
            ["Grand total", inr(b.total)],
            [b.kind === "advance" ? "Advance paid" : "Paid", inr(b.paid)],
            ...(b.balance > 0 ? [["Balance", inr(b.balance)]] : []),
            ["Payment", b.mode || "—"],
            ...(b.dueDate ? [[b.kind === "advance" ? "Due date" : "Credit due", fmtDate(b.dueDate)]] : []),
            ...(b.settledAt ? [[b.status === "Cancelled" ? "Cancelled on" : b.kind === "advance" ? "Billed on" : "Settled on", fmtDate(b.settledAt)]] : []),
            ...(b.fromAdvance ? [[b.kind === "advance" ? "Final bill" : "From advance", b.fromAdvance]] : []),
            ...(b.notes ? [["Notes", b.notes]] : []),
          ].map(([k, v]) => (
            <div key={k} className={`flex justify-between gap-3 ${k === "Grand total" ? "border-t border-black/10 pt-1.5" : ""}`}>
              <dt className="font-semibold text-black/55">{k}</dt>
              <dd className={`text-right font-bold ${k === "Balance" ? "text-rose-700" : "text-black"}`}>{v}</dd>
            </div>
          ))}
          <button
            type="button"
            onClick={() => onViewInvoice(invoiceNoOf(b))}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#002A9A] px-3 py-2 text-[11px] font-black uppercase tracking-wider text-white hover:bg-[#001F73] cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5" /> {b.kind === "advance" ? (b.status === "Advance billed" ? "View / print final bill" : "View / print advance receipt") : "View / print bill"}
          </button>
        </dl>
      </div>
    );

    const billTags = (b: Bill) => (
      <span className="flex flex-wrap gap-1">
        <Flag cls={b.kind === "advance" ? "bg-amber-50 text-amber-800" : "bg-[#E6EEFD] text-[#1E3A8A]"}>{b.kind === "advance" ? "Advance" : "Sale"}</Flag>
        <Flag cls={b.gstBill ? "bg-violet-50 text-violet-800" : "bg-black/[0.04] text-black/55"}>{b.gstBill ? "GST" : "Non-GST"}</Flag>
      </span>
    );
    const timeOf = (iso: string) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "");

    const billTable = (bills: Bill[], empty: string) =>
      bills.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <Receipt className="mx-auto h-7 w-7 text-black/20" />
          <p className="mt-2 text-xs font-bold text-black/55">{empty}</p>
        </div>
      ) : (
        <>
          {/* Laptop / tablet */}
          <table className="hidden w-full text-xs md:table">
            <thead>
              <tr className="border-y border-black/10 bg-[#F7F9FE] text-left text-[10px] font-black uppercase tracking-wider text-black/55">
                <th className="px-5 py-2.5">Bill</th>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Items</th>
                <th className="px-3 py-2.5 text-right">Total</th>
                <th className="px-3 py-2.5 text-right">Balance</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="w-20 px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {bills.map((b) => {
                const key = `${b.kind}-${b.id}`;
                const open = openBill === key;
                return (
                  <React.Fragment key={key}>
                    <tr className={`cursor-pointer ${open ? "bg-[#F7F9FE]" : "hover:bg-[#F7F9FE]"}`} onClick={() => setOpenBill(open ? null : key)}>
                      <td className="px-5 py-3">
                        <span className="block font-mono text-[13px] font-bold whitespace-nowrap">{b.invoice}</span>
                        <span className="mt-1 block">{billTags(b)}</span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="font-bold">{fmtDate(b.date)}</span>
                        <span className="block text-[10px] text-black/45">{timeOf(b.date)}</span>
                      </td>
                      <td className="max-w-[240px] px-3 py-3">
                        <span className="block truncate font-semibold text-black/75">{b.lines.map((l) => l.name).join(", ") || "—"}</span>
                        <span className="block text-[10px] text-black/45">
                          {kgText(b.kg)} · {b.mode || "—"}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right text-sm font-black tabular-nums">{inr(b.total)}</td>
                      <td className={`px-3 py-3 text-right tabular-nums ${b.balance > 0 ? "font-black text-rose-700" : "text-black/35"}`}>
                        {b.balance > 0 ? inr(b.balance) : "—"}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-black uppercase ${STATUS_STYLE[b.status]}`}>{b.status}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            title={b.kind === "advance" ? "View / print the advance invoice" : "View / print bill"}
                            onClick={(e) => {
                              e.stopPropagation();
                              onViewInvoice(invoiceNoOf(b));
                            }}
                            className="rounded-lg border border-black/10 p-1.5 text-black/70 hover:bg-white hover:text-[#002A9A] cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <span className="text-black/35">{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</span>
                        </div>
                      </td>
                    </tr>
                    {open && (
                      <tr className="bg-[#F7F9FE]">
                        <td colSpan={7} className="px-5 pb-5 pt-1">
                          {billDetail(b)}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>

          {/* Phone */}
          <ul className="divide-y divide-black/5 border-t border-black/10 md:hidden">
            {bills.map((b) => {
              const key = `${b.kind}-${b.id}`;
              const open = openBill === key;
              return (
                <li key={key} className={open ? "bg-[#F7F9FE]" : ""}>
                  <button type="button" onClick={() => setOpenBill(open ? null : key)} className="w-full space-y-2 px-4 py-3.5 text-left cursor-pointer">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="block font-mono text-[13px] font-bold">{b.invoice}</span>
                        <span className="text-[10px] font-semibold text-black/45">
                          {fmtDate(b.date)} · {timeOf(b.date)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="block text-sm font-black tabular-nums">{inr(b.total)}</span>
                        {b.balance > 0 && <span className="text-[10px] font-black text-rose-700">{inr(b.balance)} due</span>}
                      </div>
                    </div>
                    <p className="truncate text-[11px] font-semibold text-black/60">
                      {b.lines.map((l) => l.name).join(", ") || "—"} · {kgText(b.kg)}
                    </p>
                    <div className="flex flex-wrap items-center gap-1">
                      {billTags(b)}
                      <span className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${STATUS_STYLE[b.status]}`}>{b.status}</span>
                    </div>
                  </button>
                  {open && <div className="px-4 pb-4">{billDetail(b)}</div>}
                </li>
              );
            })}
          </ul>
        </>
      );

    const tabs: [Tab, string, number | null][] = [
      ["dashboard", "Dashboard", null],
      ["bills", "Bills", periodBills.length],
      ["products", "Items bought", productRows.length],
      ["advances", "Advances", pAdvances.length],
      ["credit", "Credit & payments", pCredits.length],
      ["rates", "Special rates", myRates.length],
    ];
    const dueBills = selected.bills.filter((b) => b.status === "Credit due");
    const openAdv = selected.bills.filter((b) => b.kind === "advance" && isOpenAdvance(b));
    const actionBtn = "flex h-10 items-center justify-center gap-1.5 rounded-xl border border-black/10 bg-white px-3.5 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 cursor-pointer";
    const ini = (selected.name || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "#";

    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setSelectedPhone(null)}
          className="flex items-center gap-1.5 rounded-lg px-1 text-xs font-black uppercase tracking-wider text-[#002A9A] hover:underline cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" /> All customers
        </button>

        {/* Header */}
        <div className="rounded-2xl border border-black/10 bg-white shadow-sm">
          <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 items-center gap-4">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#002A9A] text-lg font-black text-white">{ini}</span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate text-xl font-black text-black">{selected.name || "Unnamed customer"}</h3>
                  <TierBadge tier={tier} />
                  {myRates.length > 0 && <Flag cls="bg-sky-50 text-sky-800">{myRates.length} special rate{myRates.length === 1 ? "" : "s"}</Flag>}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-black/60">
                  <span className="flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5" /> +91 {selected.phone}
                  </span>
                  {selected.address && (
                    <span className="flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" /> {selected.address}
                    </span>
                  )}
                  {selected.partyGst && <span>GST {selected.partyGst}</span>}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              <a href={`tel:+91${selected.phone}`} className={actionBtn}>
                <Phone className="h-3.5 w-3.5" /> Call
              </a>
              <a href={`https://wa.me/91${selected.phone}`} target="_blank" rel="noreferrer" className={`${actionBtn} text-emerald-700`}>
                <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
              </a>
              <button type="button" onClick={exportStatement} title="Excel statement of the bills shown (period and filters)" className={actionBtn}>
                <Download className="h-3.5 w-3.5" /> Statement
              </button>
              <button
                type="button"
                onClick={() => onNewBill({ name: selected.name, phone: selected.phone, address: selected.address, partyGst: selected.partyGst })}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#002A9A] px-4 text-[11px] font-black uppercase tracking-wider text-white hover:bg-[#001F73] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> New bill
              </button>
            </div>
          </div>
          {/* Details strip */}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-b-2xl border-t border-black/10 bg-black/10 sm:grid-cols-4">
            {[
              ["Customer since", fmtDate(selected.firstAt)],
              ["Last bill", selected.lastAt ? `${fmtDate(selected.lastAt)} · ${sinceLast > 0 ? `${sinceLast}d ago` : "today"}` : "—"],
              ["All time", `${saleCount(selected)} bills · ${inr(selected.billed)}`],
            ].map(([k, v]) => (
              <div key={k} className="bg-white px-5 py-3">
                <div className="text-[9px] font-black uppercase tracking-wider text-black/45">{k}</div>
                <div className="mt-0.5 text-xs font-bold text-black">{v}</div>
              </div>
            ))}
            <div className="bg-white px-5 py-3">
              <div className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-black/45">
                <Cake className="h-3 w-3" /> Anniversary
              </div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <input
                  type="date"
                  value={birthdayDraft}
                  onChange={(e) => {
                    setBirthdayDraft(e.target.value);
                    setBirthdayMsg("");
                  }}
                  className="min-w-0 flex-1 rounded-md border border-black/10 px-1.5 py-0.5 text-xs font-bold outline-none focus:border-[#2F6FED]"
                />
                {birthdayDraft && birthdayDraft !== birthday && (
                  <button type="button" onClick={saveBirthday} className="rounded-md bg-[#002A9A] px-2 py-0.5 text-[10px] font-black uppercase text-white cursor-pointer">
                    Save
                  </button>
                )}
                {birthdayMsg && <span className="text-[10px] font-semibold text-black/50">{birthdayMsg}</span>}
              </div>
            </div>
          </div>
        </div>

        {/* Attention */}
        {(dueBills.length > 0 || openAdv.length > 0) && (
          <div className="grid gap-2 md:grid-cols-2">
            {dueBills.length > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
                <div className="flex items-center gap-2.5 text-xs font-bold text-rose-800">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    {inr(selected.outstanding)} due on {dueBills.length} credit bill{dueBills.length === 1 ? "" : "s"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCPeriod("all");
                    setCFrom("");
                    setCTo("");
                    showBills("due");
                  }}
                  className="shrink-0 rounded-lg bg-rose-700 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-white hover:bg-rose-800 cursor-pointer"
                >
                  View
                </button>
              </div>
            )}
            {openAdv.length > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                <div className="flex items-center gap-2.5 text-xs font-bold text-amber-900">
                  <CalendarClock className="h-4 w-4 shrink-0" />
                  <span>
                    {openAdv.length} open advance{openAdv.length === 1 ? "" : "s"} · {inr(selected.advanceHeld)} paid in advance
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCPeriod("all");
                    setCFrom("");
                    setCTo("");
                    showBills("openadvance");
                  }}
                  className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-white hover:bg-amber-700 cursor-pointer"
                >
                  View
                </button>
              </div>
            )}
          </div>
        )}

        {/* Period */}
        <div className="flex flex-col gap-3 rounded-2xl border border-black/10 bg-white p-4 shadow-sm xl:flex-row xl:items-center xl:justify-between">
          <div>
            <p className="text-sm font-black text-black">Dashboard</p>
            <p className="text-[11px] font-semibold text-black/55">
              Figures for <span className="font-black text-[#002A9A]">{pl}</span> · press a figure to see those bills
            </p>
          </div>
          <PeriodFilterBar
            period={cPeriod}
            from={cFrom}
            to={cTo}
            onChange={(pk, f, t) => {
              setCPeriod(pk);
              setCFrom(f);
              setCTo(t);
            }}
          />
        </div>

        {/* Main figures */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tile(IndianRupee, "Total billed", inr(p.billed), "", () => showBills("sale"), billType === "sale", `${p.bills} bill${p.bills === 1 ? "" : "s"} · ${kgText(p.kg)}`)}
          {tile(Wallet, "Paid", inr(p.paid), "text-emerald-700", () => showBills("paid"), billType === "paid", "Received on these bills")}
          {tile(Wallet, "Outstanding", inr(p.outstanding), p.outstanding > 0 ? "text-rose-700" : "text-emerald-700", () => showBills("due"), billType === "due", p.creditDue ? `${p.creditDue} unpaid credit bill${p.creditDue === 1 ? "" : "s"}` : "Nothing due")}
          {tile(CalendarClock, "Advance held", inr(p.advanceHeld), p.advanceHeld > 0 ? "text-amber-700" : "", () => showBills("openadvance"), billType === "openadvance", p.openAdvances ? `${p.openAdvances} open advance${p.openAdvances === 1 ? "" : "s"}` : "No open advances")}
        </div>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-black/10 bg-black/10 shadow-sm md:grid-cols-5">
          {[
            ["Average bill", inr(avgBill)],
            ["Average kg / bill", p.bills ? kgText(p.kg / p.bills) : "—"],
            ["Buys every", avgGap > 0 ? `${avgGap} days` : "—"],
            ["GST / non-GST", `${p.gstBills} / ${p.bills - p.gstBills}`],
            ["Discounts given", inr(p.saved)],
          ].map(([k, v]) => (
            <div key={k} className="bg-white px-4 py-3">
              <div className="text-[9px] font-black uppercase tracking-wider text-black/45">{k}</div>
              <div className="mt-0.5 text-sm font-black tabular-nums text-black">{v}</div>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex gap-1 overflow-x-auto rounded-xl border border-black/10 bg-white p-1 shadow-sm">
          {tabs.map(([key, text, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`flex shrink-0 items-center justify-center gap-1.5 lg:flex-1 whitespace-nowrap rounded-lg px-3.5 py-2 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                tab === key ? "bg-[#002A9A] text-white" : "text-black/60 hover:bg-black/5"
              }`}
            >
              {text}
              {count !== null && <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${tab === key ? "bg-white/20" : "bg-black/5"}`}>{count}</span>}
            </button>
          ))}
        </div>

        {tab === "dashboard" && (
          <>
            {/* Insights */}
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
                <h4 className="text-sm font-black text-black">Month by month</h4>
                <p className="mb-3 text-[11px] text-black/50">Press a month to see its bills.</p>
                {monthRows.length === 0 ? (
                  <p className="text-xs font-semibold text-black/50">No bills yet.</p>
                ) : (
                  <ul className="space-y-1">
                    {monthRows.map(([key, m]) => (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => {
                            showMonth(key);
                            scrollToBills();
                          }}
                          className={`w-full rounded-lg px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${monthActive(key) ? "bg-[#E6EEFD]" : "hover:bg-black/[0.03]"}`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="w-20 shrink-0 font-bold">{monthLabel(key)}</span>
                            <span className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-black/5">
                              <span className="absolute inset-y-0 left-0 rounded-full bg-[#2F6FED]" style={{ width: `${Math.max(3, (m.amount / monthMax) * 100)}%` }} />
                            </span>
                            <span className="w-24 shrink-0 text-right font-black tabular-nums">{inr(m.amount)}</span>
                          </div>
                          <div className="mt-0.5 pl-20 text-[10px] font-semibold text-black/45">
                            {m.bills} bill{m.bills === 1 ? "" : "s"} · {kgText(m.kg)}
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
                <h4 className="mb-3 text-sm font-black text-black">Buying pattern</h4>
                <dl className="space-y-2 text-xs">
                  {[
                    ["Customer type", TIER_META[tier].label],
                    ["First bill", fmtDate(selected.firstAt)],
                    ["Last bill", fmtDate(selected.lastAt)],
                    ["Buys every", avgGap > 0 ? `${avgGap} days on average` : "—"],
                    [`Most bought (${pl})`, productRows[0] ? `${productRows[0].name} (${kgText(productRows[0].kg)})` : "—"],
                    ["Open advances", String(openAdv.length)],
                    ["Unpaid credit bills", String(dueBills.length)],
                    ["Coupons used", coupons.length ? coupons.map((b) => b.coupon).join(", ") : "—"],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3 border-b border-black/5 pb-1.5">
                      <dt className="font-semibold text-black/55">{k}</dt>
                      <dd className="text-right font-bold text-black">{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            </div>
          </>
        )}

        {tab === "bills" && (
          <>
            {/* Bills */}
            <section id="crm-bills" className="scroll-mt-4 overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5">
                <div>
                  <h4 className="text-sm font-black text-black">Bills</h4>
                  <p className="text-[11px] text-black/50">Press a bill to see its items, weights, rates and payment.</p>
                </div>
                {(billType !== "all" || billGst !== "ALL" || billQuery || cPeriod !== "all" || billLimit !== 15) && (
                  <button
                    type="button"
                    onClick={() => {
                      setBillType("all");
                      setBillGst("ALL");
                      setBillQuery("");
                      setBillLimit(15);
                      setCPeriod("all");
                      setCFrom("");
                      setCTo("");
                    }}
                    className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-black uppercase tracking-wider text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" /> Reset filters
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3 px-5 py-4 lg:grid-cols-4">
                <label className="block">
                  <span className={fieldLabel}>Show</span>
                  <select className={`${control} h-10 w-full cursor-pointer`} value={billLimit} onChange={(e) => setBillLimit(Number(e.target.value))}>
                    {LIMITS.map(([n, text]) => (
                      <option key={n} value={n}>{text}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className={fieldLabel}>Bill type</span>
                  <select className={`${control} h-10 w-full cursor-pointer`} value={billType} onChange={(e) => setBillType(e.target.value as BillType)}>
                    {BILL_TYPES.map(([key, text]) => (
                      <option key={key} value={key}>
                        {text} ({periodBills.filter((b) => matchType(b, key)).length})
                      </option>
                    ))}
                  </select>
                </label>
                <GstFilter value={billGst} onChange={setBillGst} />
                <div className="max-lg:col-span-2">{searchBox}</div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/5 bg-[#F7F9FE] px-5 py-2.5 text-[11px] font-bold text-black/60">
                <span>
                  Showing <span className="text-black">{shownBills.length}</span> of {filteredBills.length} bill{filteredBills.length === 1 ? "" : "s"} · {pl}
                </span>
                <span className="flex items-center gap-3">
                  <span>
                    Total <span className="font-black text-black">{inr(shownTotal)}</span> · {kgText(shownKg)}
                  </span>
                  {billLimit > 0 && filteredBills.length > billLimit && (
                    <button type="button" onClick={() => setBillLimit(0)} className="font-black text-[#1D4ED8] hover:underline cursor-pointer">
                      Show all {filteredBills.length}
                    </button>
                  )}
                </span>
              </div>
              {billTable(shownBills, periodBills.length ? "No bills match these filters." : `No bills in ${pl.toLowerCase()}.`)}
            </section>

          </>
        )}

        {tab === "products" && (
          <section className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
            <div className="px-5 pb-3 pt-5">
              <h4 className="text-sm font-black text-black">Items bought</h4>
              <p className="text-[11px] text-black/50">{pl}</p>
            </div>
            {productRows.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <Package className="mx-auto h-7 w-7 text-black/20" />
                <p className="mt-2 text-xs font-bold text-black/55">Nothing bought in this period.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-y border-black/10 bg-[#F7F9FE] text-left text-[10px] font-black uppercase tracking-wider text-black/55">
                      <th className="px-5 py-2.5">Item</th>
                      <th className="px-3 py-2.5 text-right">Kg bought</th>
                      <th className="px-3 py-2.5 text-right">Amount</th>
                      <th className="px-3 py-2.5 text-right">Avg rate / kg</th>
                      <th className="px-3 py-2.5 text-right">Last rate / kg</th>
                      <th className="px-3 py-2.5 text-right">Times bought</th>
                      <th className="px-5 py-2.5">Last bought</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5">
                    {productRows.map((x) => (
                      <tr key={x.name} className="hover:bg-[#F7F9FE]">
                        <td className="px-5 py-3 font-bold">{x.name}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{kgText(x.kg)}</td>
                        <td className="px-3 py-3 text-right font-black tabular-nums">{inr(x.amount)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{x.kg ? inr(x.amount / x.kg) : "—"}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{inr(x.lastRate)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{x.bills}</td>
                        <td className="px-5 py-3 whitespace-nowrap">{fmtDate(x.last)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === "advances" && (
          <section className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
            <div className="flex flex-wrap items-end justify-between gap-3 px-5 pb-4 pt-5">
              <div>
                <h4 className="text-sm font-black text-black">Advance orders</h4>
                <p className="text-[11px] text-black/50">{pl} · advance paid, due date, balance and the final bill each became.</p>
              </div>
              <div className="w-full sm:w-72">{searchBox}</div>
            </div>
            {billTable(pAdvances.filter(matchSearch), "No advance orders in this period.")}
          </section>
        )}

        {tab === "credit" && (
          <div className="space-y-4">
            <section className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
              <div className="flex flex-wrap items-end justify-between gap-3 px-5 pb-4 pt-5">
                <div>
                  <h4 className="text-sm font-black text-black">Credit bills</h4>
                  <p className="text-[11px] text-black/50">
                    {pl} · outstanding now: <strong className={selected.outstanding > 0 ? "text-rose-700" : "text-emerald-700"}>{inr(selected.outstanding)}</strong>
                  </p>
                </div>
                <div className="w-full sm:w-72">{searchBox}</div>
              </div>
              {billTable(pCredits.filter(matchSearch), "No credit bills in this period.")}
            </section>
            <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
              <h4 className="mb-3 text-sm font-black text-black">Payments received by mode · {pl}</h4>
              {modeMap.size === 0 ? (
                <p className="text-xs font-semibold text-black/50">No payments in this period.</p>
              ) : (
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {[...modeMap.entries()].map(([mode, e]) => (
                    <div key={mode} className="rounded-xl border border-black/10 bg-[#F7F9FE] p-3">
                      <div className="text-[10px] font-black uppercase tracking-wider text-black/55">{mode}</div>
                      <div className="mt-1 text-base font-black tabular-nums">{inr(e.amount)}</div>
                      <div className="text-[10px] font-semibold text-black/45">{e.count} payment{e.count === 1 ? "" : "s"}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === "rates" && (
          <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
            <h4 className="text-sm font-black text-black">Special rates</h4>
            <p className="mb-4 text-[11px] text-black/50">These rates replace the list rate whenever you bill this customer.</p>
            <CustomerRatesEditor
              channel={channel}
              products={products}
              rates={rates}
              onRatesChange={onRatesChange}
              customer={{ phone: selected.phone, name: selected.name }}
            />
          </section>
        )}
      </div>
    );
  }

  const showTabs: [Status, string][] = [
    ["all", "All customers"],
    ["due", "Credit due"],
    ["advance", "Open advance"],
    ["rates", "Special rates"],
    ["gst", "Has GST no."],
    ["inactive", "Not seen 30+ days"],
  ];
  const tierOrder: Tier[] = ["top", "regular", "new", "occasional", "lapsed", "none"];
  const listPl = periodLabel(period, fromDate, toDate);
  const initials = (c: Customer) =>
    (c.name || "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "#";
  const daysAgo = (iso: string) => {
    if (!iso) return "";
    const d = daysBetween(iso, new Date().toISOString());
    return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
  };
  const selectCls = `${control} h-10 w-full cursor-pointer`;

  /** Outstanding and open advances of a customer, as clear pills (or "All clear"). */
  const pending = (c: Customer) => {
    const adv = openAdvances(c);
    if (c.outstanding <= 0 && !adv) {
      return <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-700">All clear</span>;
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        {c.outstanding > 0 && (
          <button
            type="button"
            title="See the unpaid credit bills"
            onClick={(e) => {
              e.stopPropagation();
              openCustomer(c.phone, "due");
            }}
            className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-rose-700 hover:bg-rose-100 cursor-pointer"
          >
            {inr(c.outstanding)} due
          </button>
        )}
        {adv > 0 && (
          <button
            type="button"
            title="See the open advance orders"
            onClick={(e) => {
              e.stopPropagation();
              openCustomer(c.phone, "openadvance");
            }}
            className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-800 hover:bg-amber-100 cursor-pointer"
          >
            {adv} advance · {inr(c.advanceHeld)}
          </button>
        )}
      </div>
    );
  };

  const nameBlock = (c: Customer, st: ReturnType<typeof statsOf>) => {
    const rc = rateCount(c.phone);
    return (
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E6EEFD] text-xs font-black text-[#002A9A]">{initials(c)}</span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-bold text-black">{c.name || "Unnamed customer"}</span>
            <TierBadge tier={tierOf(c)} />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-black/50">
            <span>+91 {c.phone}</span>
            {rc > 0 && <Flag cls="bg-sky-50 text-sky-800">{rc} special rate{rc === 1 ? "" : "s"}</Flag>}
            {st.gstBills > 0 && <Flag cls="bg-violet-50 text-violet-800">{st.gstBills} GST bill{st.gstBills === 1 ? "" : "s"}</Flag>}
            {c.partyGst && <Flag cls="bg-black/[0.04] text-black/60">GST {c.partyGst}</Flag>}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Period */}
      <div className="flex flex-col gap-3 rounded-2xl border border-black/10 bg-white p-4 shadow-sm xl:flex-row xl:items-center xl:justify-between">
        <div>
          <p className="text-sm font-black text-black">Customers</p>
          <p className="text-[11px] font-semibold text-black/55">
            Figures for <span className="font-black text-[#002A9A]">{listPl}</span>
            {period !== "all" ? " · only customers who bought in this period" : " · press a customer to see their dashboard and bills"}
          </p>
        </div>
        <PeriodFilterBar
          period={period}
          from={fromDate}
          to={toDate}
          onChange={(pk, f, t) => {
            setPeriod(pk);
            setFromDate(f);
            setToDate(t);
          }}
        />
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile(Users, filtersOn ? "Customers shown" : "Customers", String(totals.count), "", undefined, false, `${tierCounts.new || 0} new · ${tierCounts.lapsed || 0} inactive`)}
        {tile(IndianRupee, "Total billed", inr(totals.billed), "", undefined, false, `${totals.bills} bill${totals.bills === 1 ? "" : "s"} · ${kgText(totals.kg)}`)}
        {tile(Wallet, "Outstanding", inr(totals.outstanding), totals.outstanding > 0 ? "text-rose-700" : "text-emerald-700", () => setStatus(status === "due" ? "all" : "due"), status === "due", `${counts.due} customer${counts.due === 1 ? "" : "s"} with credit due`)}
        {tile(CalendarClock, "Advance held", inr(totals.advanceHeld), totals.advanceHeld > 0 ? "text-amber-700" : "", () => setStatus(status === "advance" ? "all" : "advance"), status === "advance", `${counts.advance} customer${counts.advance === 1 ? "" : "s"} with open advances`)}
      </div>

      {/* Find & filter */}
      <div className="space-y-4 rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
        <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
          <label className="block">
            <span className={fieldLabel}>Customer name</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/40" />
              <input
                className="h-10 w-full rounded-xl border border-black/10 bg-white pl-8 pr-8 text-xs font-semibold outline-none focus:border-[#2F6FED]"
                placeholder="Search name..."
                value={nameQ}
                onChange={(e) => setNameQ(e.target.value)}
              />
              {nameQ && (
                <button type="button" onClick={() => setNameQ("")} aria-label="Clear" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-black/40 hover:text-black cursor-pointer">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </label>
          <label className="block">
            <span className={fieldLabel}>Mobile number</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/40" />
              <input
                className="h-10 w-full rounded-xl border border-black/10 bg-white pl-8 pr-8 text-xs font-semibold outline-none focus:border-[#2F6FED]"
                placeholder="Search mobile..."
                inputMode="numeric"
                value={phoneQ}
                onChange={(e) => setPhoneQ(e.target.value)}
              />
              {phoneQ && (
                <button type="button" onClick={() => setPhoneQ("")} aria-label="Clear" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-black/40 hover:text-black cursor-pointer">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </label>
          <label className="block">
            <span className={fieldLabel}>Bill no.</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/40" />
              <input
                className="h-10 w-full rounded-xl border border-black/10 bg-white pl-8 pr-8 text-xs font-semibold outline-none focus:border-[#2F6FED]"
                placeholder="e.g. INV-2026-..."
                value={billQ}
                onChange={(e) => setBillQ(e.target.value)}
              />
              {billQ && (
                <button type="button" onClick={() => setBillQ("")} aria-label="Clear" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-black/40 hover:text-black cursor-pointer">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </label>
          <label className="block">
            <span className={fieldLabel}>GST no.</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/40" />
              <input
                className="h-10 w-full rounded-xl border border-black/10 bg-white pl-8 pr-8 text-xs font-semibold outline-none focus:border-[#2F6FED]"
                placeholder="Search GST no..."
                value={gstQ}
                onChange={(e) => setGstQ(e.target.value)}
              />
              {gstQ && (
                <button type="button" onClick={() => setGstQ("")} aria-label="Clear" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-black/40 hover:text-black cursor-pointer">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </label>
          <label className="block">
            <span className={fieldLabel}>Sort by</span>
            <select className={`${control} h-10 w-full cursor-pointer`} value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
              <option value="recent">Most recent</option>
              <option value="oldest">Longest since last bill</option>
              <option value="billed">Highest billed</option>
              <option value="kg">Most kg bought</option>
              <option value="bills">Most bills</option>
              <option value="outstanding">Highest outstanding</option>
              <option value="name">Name A–Z</option>
            </select>
          </label>
          <button
            type="button"
            onClick={exportAll}
            disabled={list.length === 0}
            className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-black/10 bg-white px-4 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 disabled:opacity-40 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Excel
          </button>
        </div>

        {/* Show: quick tabs */}
        <div>
          <span className={fieldLabel}>Show</span>
          <div className="flex gap-1 overflow-x-auto rounded-xl bg-black/[0.03] p-1">
            {showTabs.map(([key, text]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatus(key)}
                className={`flex shrink-0 items-center justify-center gap-1.5 lg:flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-[11px] font-black transition-colors cursor-pointer ${
                  status === key ? "bg-white text-[#002A9A] shadow-sm" : "text-black/60 hover:text-black"
                }`}
              >
                {text}
                <span className={`rounded-full px-1.5 text-[10px] ${status === key ? "bg-[#E6EEFD]" : "bg-black/5"}`}>{counts[key]}</span>
              </button>
            ))}
          </div>
        </div>

        {/* More filters */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <label className="block">
            <span className={fieldLabel}>Customer type</span>
            <select className={selectCls} value={tierFilter} onChange={(e) => setTierFilter(e.target.value as "all" | Tier)}>
              <option value="all">All types ({customers.length})</option>
              {tierOrder.map((t) => (
                <option key={t} value={t}>
                  {TIER_META[t].label} ({tierCounts[t] || 0})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={fieldLabel}>GST / Non-GST bills</span>
            <select className={selectCls} value={custGst} onChange={(e) => setCustGst(e.target.value as CustGst)}>
              <option value="ALL">All bills</option>
              <option value="GST">Has GST bills</option>
              <option value="NONGST">Has non-GST bills</option>
            </select>
          </label>
          <label className="block">
            <span className={fieldLabel}>Bought item</span>
            <select className={selectCls} value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
              <option value="">Any item</option>
              {groupRateProducts(products).map(([cat, items]) => (
                <optgroup key={cat} label={cat}>
                  {items.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={fieldLabel}>Billed at least (₹)</span>
            <input
              type="number"
              min="0"
              className={`${control} h-10 w-full`}
              placeholder="Any amount"
              value={minBilled}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setMinBilled(e.target.value)}
            />
          </label>
        </div>

        {filtersOn && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/5 pt-3">
            <p className="text-[11px] font-semibold text-black/55">
              {list.length} of {customers.length} customer{customers.length === 1 ? "" : "s"} match these filters
            </p>
            <button
              type="button"
              onClick={clearFilters}
              className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-black uppercase tracking-wider text-rose-700 hover:bg-rose-50 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" /> Clear all filters
            </button>
          </div>
        )}
      </div>

      {/* List */}
      <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
        {list.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Users className="mx-auto h-8 w-8 text-black/20" />
            <p className="mt-2 text-sm font-bold text-black/60">
              {customers.length === 0 ? "No customers yet" : "No customers match these filters"}
            </p>
            <p className="mt-1 text-xs font-semibold text-black/45">
              {customers.length === 0 ? "They appear here after their first bill." : "Try another period or clear the filters."}
            </p>
          </div>
        ) : (
          <>
            {/* Laptop / tablet: table */}
            <table className="hidden w-full text-xs md:table">
              <thead>
                <tr className="border-b border-black/10 bg-[#F7F9FE] text-left text-[10px] font-black uppercase tracking-wider text-black/55">
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-3 py-3 text-right">Bills</th>
                  <th className="px-3 py-3 text-right">Kg bought</th>
                  <th className="px-3 py-3 text-right">Billed</th>
                  <th className="px-5 py-3">Pending</th>
                  <th className="px-3 py-3">Last bill</th>
                  <th className="w-10 px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {list.map(({ c, st }) => (
                  <tr key={c.phone} onClick={() => openCustomer(c.phone)} className="group cursor-pointer hover:bg-[#F7F9FE]" title="Open this customer's dashboard and bills">
                    <td className="px-5 py-3.5">{nameBlock(c, st)}</td>
                    <td className="px-3 py-3.5 text-right text-sm font-bold tabular-nums">{st.bills}</td>
                    <td className="px-3 py-3.5 text-right tabular-nums text-black/70">{st.kg ? kgText(st.kg) : "—"}</td>
                    <td className="px-3 py-3.5 text-right text-sm font-black tabular-nums">{inr(st.billed)}</td>
                    <td className="px-5 py-3.5">{pending(c)}</td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <div className="font-bold text-black">{fmtDate(c.lastAt)}</div>
                      <div className="text-[10px] font-semibold text-black/45">{daysAgo(c.lastAt)}</div>
                    </td>
                    <td className="px-3 py-3.5 text-black/30 group-hover:text-[#002A9A]">
                      <ChevronRight className="h-4 w-4" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Phone: cards */}
            <ul className="divide-y divide-black/5 md:hidden">
              {list.map(({ c, st }) => (
                <li key={c.phone}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openCustomer(c.phone)}
                    onKeyDown={(e) => e.key === "Enter" && openCustomer(c.phone)}
                    className="space-y-3 px-4 py-4 active:bg-[#F7F9FE] cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      {nameBlock(c, st)}
                      <ChevronRight className="mt-3 h-4 w-4 shrink-0 text-black/30" />
                    </div>
                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#F7F9FE] p-2.5 text-center">
                      <div>
                        <div className="text-[9px] font-black uppercase tracking-wider text-black/45">Bills</div>
                        <div className="text-sm font-black tabular-nums">{st.bills}</div>
                      </div>
                      <div>
                        <div className="text-[9px] font-black uppercase tracking-wider text-black/45">Kg</div>
                        <div className="text-sm font-black tabular-nums">{r3(st.kg).toLocaleString("en-IN", { maximumFractionDigits: 3 })}</div>
                      </div>
                      <div>
                        <div className="text-[9px] font-black uppercase tracking-wider text-black/45">Billed</div>
                        <div className="text-sm font-black tabular-nums">{inr(st.billed)}</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {pending(c)}
                      <span className="text-[10px] font-semibold text-black/45">Last bill {fmtDate(c.lastAt)} · {daysAgo(c.lastAt)}</span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
