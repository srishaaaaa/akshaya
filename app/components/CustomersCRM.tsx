"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CalendarClock,
  Cake,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  IndianRupee,
  MapPin,
  Package,
  Phone,
  Receipt,
  Search,
  Tag,
  Ticket,
  Users,
  Wallet,
  X,
} from "lucide-react";
import CustomerRatesEditor, { type RateProduct } from "./CustomerRatesEditor";
import type { CustomerRate, SaleChannel } from "@/app/pos/customerRateActions";
import { getCustomerProfile, saveCustomerBirthday } from "@/app/pos/birthdayActions";
import { getOrderTotals } from "@/lib/orderTotals";
import { paymentModeLabel } from "@/lib/paymentRows";
import { buildXlsx, buildXlsxMulti, type XlsxCell } from "@/lib/xlsx";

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
const dayStart = (iso: string) => new Date(`${iso}T00:00:00`).toISOString();
const dayEnd = (iso: string) => new Date(`${iso}T23:59:59.999`).toISOString();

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
      productId: String(it.product_id ?? ""),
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

type Tab = "overview" | "purchases" | "products" | "advances" | "credit" | "rates";
type Status = "all" | "due" | "advance" | "rates" | "gst" | "inactive" | "new";
type Period = "all" | "7" | "30" | "90" | "365" | "custom";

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
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"recent" | "billed" | "outstanding" | "kg" | "bills" | "name" | "oldest">("recent");
  const [status, setStatus] = useState<Status>("all");
  const [period, setPeriod] = useState<Period>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [productFilter, setProductFilter] = useState("");
  const [minBilled, setMinBilled] = useState("");
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [openBill, setOpenBill] = useState<string | null>(null);
  const [billQuery, setBillQuery] = useState("");
  const [birthday, setBirthday] = useState<string>("");
  const [birthdayDraft, setBirthdayDraft] = useState<string>("");
  const [birthdayMsg, setBirthdayMsg] = useState<string>("");

  const label = channel === "wholesale" ? "Wholesale" : "Retail";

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
      const gst = String(raw.party_gst_no || "").trim();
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
      // Deposit (DEP-) rows are shown from the advance list below.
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
        delivery: t.delivery,
        total: t.grandTotal,
        paid: open ? r2(t.grandTotal - t.balance) : t.grandTotal,
        balance: open ? t.balance : 0,
        mode: paymentModeLabel(o),
        status: open ? "Credit due" : credit ? "Credit paid" : "Paid",
        dueDate: String(o.credit_due_date || o.due_date || ""),
        settledAt: String(o.credit_paid_at || ""),
        notes: String(o.notes || ""),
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
  const openAdvances = (c: Customer) => c.bills.filter((b) => b.kind === "advance" && (b.status === "Advance open" || b.status === "Advance ready")).length;

  // Date window for "bought in": quick periods or a custom range.
  const range = useMemo(() => {
    if (period === "custom") return { from: fromDate ? dayStart(fromDate) : "", to: toDate ? dayEnd(toDate) : "" };
    if (period === "all") return { from: "", to: "" };
    return { from: new Date(Date.now() - Number(period) * 86400000).toISOString(), to: "" };
  }, [period, fromDate, toDate]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    const min = Number(minBilled) || 0;
    const now = Date.now();
    const filtered = customers.filter((c) => {
      if (status === "due" && c.outstanding <= 0) return false;
      if (status === "advance" && openAdvances(c) === 0) return false;
      if (status === "rates" && rateCount(c.phone) === 0) return false;
      if (status === "gst" && !c.partyGst) return false;
      if (status === "inactive" && (!c.lastAt || now - new Date(c.lastAt).getTime() < 30 * 86400000)) return false;
      if (status === "new" && (!c.firstAt || now - new Date(c.firstAt).getTime() > 30 * 86400000)) return false;
      if (min > 0 && c.billed < min) return false;
      if (range.from || range.to || productFilter) {
        const hit = c.bills.some(
          (b) =>
            b.status !== "Cancelled" &&
            (!range.from || b.date >= range.from) &&
            (!range.to || b.date <= range.to) &&
            (!productFilter || b.lines.some((l) => l.productId === productFilter)),
        );
        if (!hit) return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (digits.length > 0 && c.phone.includes(digits)) ||
        c.partyGst.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        c.bills.some((b) => b.invoice.toLowerCase().includes(q))
      );
    });
    const sorted = [...filtered];
    if (sortBy === "billed") sorted.sort((a, b) => b.billed - a.billed);
    else if (sortBy === "outstanding") sorted.sort((a, b) => b.outstanding - a.outstanding);
    else if (sortBy === "kg") sorted.sort((a, b) => b.kg - a.kg);
    else if (sortBy === "bills") sorted.sort((a, b) => b.bills.length - a.bills.length);
    else if (sortBy === "name") sorted.sort((a, b) => (a.name || a.phone).localeCompare(b.name || b.phone));
    else if (sortBy === "oldest") sorted.sort((a, b) => (a.lastAt > b.lastAt ? 1 : -1));
    else sorted.sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, query, sortBy, status, range, productFilter, minBilled, rates]);

  const filtersOn = Boolean(query || status !== "all" || period !== "all" || productFilter || minBilled);
  const clearFilters = () => {
    setQuery("");
    setStatus("all");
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

  const totals = useMemo(
    () => ({
      count: list.length,
      billed: list.reduce((n, c) => n + c.billed, 0),
      outstanding: list.reduce((n, c) => n + c.outstanding, 0),
      advanceHeld: list.reduce((n, c) => n + c.advanceHeld, 0),
      kg: list.reduce((n, c) => n + c.kg, 0),
    }),
    [list],
  );

  const selected = selectedPhone ? customers.find((c) => c.phone === selectedPhone) || null : null;

  // Birthday comes from the shared customer profile.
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

  const openCustomer = (phone: string) => {
    setSelectedPhone(phone);
    setTab("overview");
    setOpenBill(null);
    setBillQuery("");
  };

  const tile = (Icon: React.ElementType, title: string, value: string, tone = "") => (
    <div className="rounded-xl border border-black/10 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-black/55">
        <Icon className="h-3.5 w-3.5 text-shop" />
        {title}
      </div>
      <div className={`mt-1 text-lg font-black tabular-nums ${tone || "text-black"}`}>{value}</div>
    </div>
  );

  const control =
    "rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-bold outline-none focus:border-[#2F6FED]";

  const exportAll = () => {
    const rows: XlsxCell[][] = list.map((c, i) => [
      i + 1,
      c.name || "",
      `+91 ${c.phone}`,
      c.address,
      c.partyGst,
      c.bills.filter((b) => b.kind === "bill" && b.status !== "Cancelled").length,
      r3(c.kg),
      r2(c.billed),
      r2(c.paid),
      r2(c.outstanding),
      openAdvances(c),
      r2(c.advanceHeld),
      rateCount(c.phone),
      fmtDate(c.firstAt),
      fmtDate(c.lastAt),
    ]);
    downloadBlob(
      buildXlsx({
        sheetName: `${label} Customers`,
        headers: ["#", "Name", "Mobile", "Address", "Party GST No.", "Bills", "Kg Bought", "Total Billed (₹)", "Paid (₹)", "Outstanding (₹)", "Open Advances", "Advance Held (₹)", "Special Rates", "Customer Since", "Last Bill"],
        rows,
        widths: [5, 24, 16, 30, 18, 7, 11, 15, 13, 15, 13, 15, 12, 14, 14],
      }),
      `akshaya-${channel}-customers.xlsx`,
    );
  };

  if (selected) {
    const bq = billQuery.trim().toLowerCase();
    const matchBill = (b: Bill) =>
      !bq || b.invoice.toLowerCase().includes(bq) || b.lines.some((l) => l.name.toLowerCase().includes(bq)) || b.mode.toLowerCase().includes(bq);
    const sales = selected.bills.filter((b) => b.kind === "bill");
    const liveSales = sales.filter((b) => b.status !== "Cancelled");
    const advances = selected.bills.filter((b) => b.kind === "advance");
    const credits = sales.filter((b) => b.status === "Credit due" || b.status === "Credit paid");
    const myRates = rates.filter((r) => r.sale_channel === channel && r.phone === selected.phone);
    const avgBill = liveSales.length ? selected.billed / liveSales.length : 0;
    const dates = liveSales.map((b) => b.date).filter(Boolean).sort();
    const avgGap = dates.length > 1 ? Math.round(daysBetween(dates[0], dates[dates.length - 1]) / (dates.length - 1)) : 0;
    const sinceLast = selected.lastAt ? daysBetween(selected.lastAt, new Date().toISOString()) : 0;

    // Product-wise totals from every sale.
    const productMap = new Map<string, { name: string; kg: number; amount: number; bills: number; last: string; lastRate: number }>();
    for (const b of liveSales) {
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

    // Payment modes across sales and advance deposits.
    const modeMap = new Map<string, { count: number; amount: number }>();
    for (const b of selected.bills) {
      if (b.status === "Cancelled" || b.paid <= 0) continue;
      const m = (b.mode || "CASH").toUpperCase();
      const e = modeMap.get(m) || { count: 0, amount: 0 };
      e.count += 1;
      e.amount += b.paid;
      modeMap.set(m, e);
    }
    const coupons = liveSales.filter((b) => b.coupon);

    const exportStatement = () => {
      const billRows: XlsxCell[][] = selected.bills.map((b, i) => [
        i + 1,
        b.invoice,
        fmtDateTime(b.date),
        b.kind === "advance" ? "Advance" : "Sale",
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
      for (const b of selected.bills) {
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
              ["Address", selected.address],
              ["Party GST No.", selected.partyGst],
              ["Birthday", birthday ? fmtDate(birthday) : ""],
              ["Counter", label],
              ["Customer since", fmtDate(selected.firstAt)],
              ["Last bill", fmtDate(selected.lastAt)],
              ["Bills", liveSales.length],
              ["Kg bought", r3(selected.kg)],
              ["Total billed (₹)", r2(selected.billed)],
              ["Paid (₹)", r2(selected.paid)],
              ["Outstanding (₹)", r2(selected.outstanding)],
              ["Advance held (₹)", r2(selected.advanceHeld)],
              ["Discounts given (₹)", r2(selected.saved)],
            ],
            widths: [22, 40],
          },
          {
            sheetName: "Bills",
            headers: ["#", "Bill No.", "Date", "Type", "Items", "Kg", "Subtotal (₹)", "Discount (₹)", "Coupon", "GST (₹)", "Delivery (₹)", "Total (₹)", "Paid (₹)", "Balance (₹)", "Payment", "Status", "Due / Delivery"],
            rows: billRows,
            widths: [5, 16, 18, 9, 50, 9, 12, 12, 12, 10, 11, 12, 12, 12, 16, 14, 14],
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
            rows: productRows.map((p) => [p.name, r3(p.kg), r2(p.amount), p.bills, r2(p.lastRate), fmtDate(p.last)]),
            widths: [30, 12, 14, 13, 16, 14],
          },
        ]),
        `akshaya-${channel}-${selected.phone}-statement.xlsx`,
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

    const billSearch = (
      <div className="relative mx-5 mb-3 max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/40" />
        <input
          className="w-full rounded-lg border border-black/10 bg-white py-2 pl-8 pr-3 text-xs font-semibold outline-none focus:border-[#2F6FED]"
          placeholder="Search bill no., product or payment"
          value={billQuery}
          onChange={(e) => setBillQuery(e.target.value)}
        />
      </div>
    );

    const billTable = (all: Bill[], empty: string) => {
      const bills = all.filter(matchBill);
      return bills.length === 0 ? (
        <p className="px-5 pb-5 text-xs font-semibold text-black/50">{all.length ? "No bills match your search." : empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-y border-black/10 bg-black/[0.02] text-left text-[10px] font-black uppercase tracking-wider text-black/60">
                <th className="w-8 px-3 py-2" />
                <th className="px-2 py-2">Bill No.</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Items</th>
                <th className="px-3 py-2 text-right">Kg</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2 text-right">Paid</th>
                <th className="px-3 py-2 text-right">Balance</th>
                <th className="px-3 py-2">Payment</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {bills.map((b) => {
                const key = `${b.kind}-${b.id}`;
                const open = openBill === key;
                return (
                  <React.Fragment key={key}>
                    <tr className="cursor-pointer hover:bg-[#F7F9FE]" onClick={() => setOpenBill(open ? null : key)}>
                      <td className="px-3 py-2 text-black/40">{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                      <td className="px-2 py-2 font-mono font-bold">{b.invoice}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{fmtDate(b.date)}</td>
                      <td className="px-3 py-2 max-w-[220px] truncate text-black/70">{b.lines.map((l) => l.name).join(", ") || "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r3(b.kg).toLocaleString("en-IN", { maximumFractionDigits: 3 })}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{inr(b.total)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(b.paid)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${b.balance > 0 ? "font-bold text-rose-700" : "text-black/40"}`}>
                        {b.balance > 0 ? inr(b.balance) : "—"}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-[10px] font-bold uppercase text-black/60">{b.mode || "—"}</td>
                      <td className="px-3 py-2">
                        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${STATUS_STYLE[b.status]}`}>{b.status}</span>
                      </td>
                      <td className="px-4 py-2 text-right">
                        {b.kind === "bill" && (
                          <button
                            type="button"
                            title="View / print bill"
                            onClick={(e) => {
                              e.stopPropagation();
                              onViewInvoice(b.invoice || b.id);
                            }}
                            className="rounded-md border border-black/10 p-1.5 hover:bg-black/5 cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                    {open && (
                      <tr className="bg-[#F7F9FE]">
                        <td colSpan={11} className="px-5 py-4">
                          <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-left text-[10px] font-black uppercase tracking-wider text-black/50">
                                  <th className="py-1">Particulars</th>
                                  <th className="py-1 text-right">Weight (Kg)</th>
                                  <th className="py-1 text-right">Rate / Kg</th>
                                  <th className="py-1 text-right">Amount</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-black/5">
                                {b.lines.map((l, i) => (
                                  <tr key={i}>
                                    <td className="py-1.5">
                                      <span className="font-bold">{l.name}</span>
                                      {l.desc && <span className="text-black/50"> · {l.desc}</span>}
                                    </td>
                                    <td className="py-1.5 text-right tabular-nums">{r3(l.kg).toFixed(3)}</td>
                                    <td className="py-1.5 text-right tabular-nums">{inr(l.rate)}</td>
                                    <td className="py-1.5 text-right font-bold tabular-nums">{inr(l.amount)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <dl className="space-y-1 rounded-xl border border-black/10 bg-white p-3 text-xs">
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
                                ...(b.dueDate ? [[b.kind === "advance" ? "Delivery date" : "Credit due", fmtDate(b.dueDate)]] : []),
                                ...(b.settledAt ? [[b.status === "Cancelled" ? "Cancelled on" : b.kind === "advance" ? "Billed on" : "Settled on", fmtDate(b.settledAt)]] : []),
                                ...(b.fromAdvance ? [[b.kind === "advance" ? "Final bill" : "From advance", b.fromAdvance]] : []),
                                ...(b.notes ? [["Notes", b.notes]] : []),
                              ].map(([k, v]) => (
                                <div key={k} className="flex justify-between gap-3">
                                  <dt className="font-semibold text-black/55">{k}</dt>
                                  <dd className="text-right font-bold text-black">{v}</dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    };

    const tabs: [Tab, string, number | null][] = [
      ["overview", "Overview", null],
      ["purchases", "Purchase history", liveSales.length],
      ["products", "Products bought", productRows.length],
      ["advances", "Advances", advances.length],
      ["credit", "Credit & payments", credits.length],
      ["rates", "Special rates", myRates.length],
    ];

    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setSelectedPhone(null)}
          className="flex items-center gap-1.5 text-xs font-bold text-shop hover:underline cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" /> All {label.toLowerCase()} customers
        </button>

        {/* Profile */}
        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xl font-black text-black truncate">{selected.name || "Unnamed customer"}</h3>
              <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider ${channel === "wholesale" ? "bg-[#002A9A] text-white" : "bg-[#E6EEFD] text-[#002A9A]"}`}>
                {label}
              </span>
              {selected.outstanding > 0 && (
                <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[10px] font-black uppercase text-rose-700">Credit due</span>
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-black/60">
              <span className="flex items-center gap-1">
                <Phone className="h-3.5 w-3.5" /> +91 {selected.phone}
              </span>
              {selected.partyGst && <span>Party GST No.: {selected.partyGst}</span>}
              {selected.firstAt && <span>Customer since {fmtDate(selected.firstAt)}</span>}
              {selected.lastAt && <span>Last bill {fmtDate(selected.lastAt)}{sinceLast > 0 ? ` (${sinceLast} days ago)` : " (today)"}</span>}
            </div>
            {selected.address && (
              <p className="flex items-start gap-1 text-xs text-black/60">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {selected.address}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <Cake className="h-3.5 w-3.5 text-shop" />
              <span className="font-semibold text-black/60">Birthday</span>
              <input
                type="date"
                value={birthdayDraft}
                onChange={(e) => {
                  setBirthdayDraft(e.target.value);
                  setBirthdayMsg("");
                }}
                className="rounded-lg border border-black/10 px-2 py-1 text-xs font-semibold outline-none focus:border-[#2F6FED]"
              />
              {birthdayDraft && birthdayDraft !== birthday && (
                <button type="button" onClick={saveBirthday} className="rounded-lg bg-[#1D4ED8] px-2.5 py-1 text-[10px] font-black uppercase text-white cursor-pointer">
                  Save
                </button>
              )}
              {birthdayMsg && <span className="text-[11px] font-semibold text-black/50">{birthdayMsg}</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <a
              href={`tel:+91${selected.phone}`}
              className="rounded-lg border border-black/10 px-3 py-2 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5"
            >
              Call
            </a>
            <a
              href={`https://wa.me/91${selected.phone}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-black/10 px-3 py-2 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5"
            >
              WhatsApp
            </a>
            <button
              type="button"
              onClick={exportStatement}
              className="flex items-center gap-1.5 rounded-lg border border-black/10 px-3 py-2 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Statement
            </button>
            <button
              type="button"
              onClick={() => onNewBill({ name: selected.name, phone: selected.phone, address: selected.address, partyGst: selected.partyGst })}
              className="rounded-lg bg-[#1D4ED8] px-3 py-2 text-[11px] font-black uppercase tracking-wider text-white hover:bg-[#1E3A8A] cursor-pointer"
            >
              New {label} bill
            </button>
          </div>
        </div>

        {/* Key figures */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {tile(Receipt, "Bills", String(liveSales.length))}
          {tile(IndianRupee, "Total billed", inr(selected.billed))}
          {tile(Wallet, "Paid", inr(selected.paid), "text-emerald-700")}
          {tile(Wallet, "Outstanding", inr(selected.outstanding), selected.outstanding > 0 ? "text-rose-700" : "")}
          {tile(CalendarClock, "Advance held", inr(selected.advanceHeld), selected.advanceHeld > 0 ? "text-amber-700" : "")}
          {tile(Package, "Kg bought", kgText(selected.kg))}
          {tile(IndianRupee, "Average bill", inr(avgBill))}
          {tile(Ticket, "Discounts given", inr(selected.saved))}
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-sm">
          {tabs.map(([key, text, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-xl px-3.5 py-2 text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                tab === key ? "bg-[#002A9A] text-white" : "text-black/60 hover:bg-black/5"
              }`}
            >
              {text}
              {count !== null && <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[9px] ${tab === key ? "bg-white/20" : "bg-black/5"}`}>{count}</span>}
            </button>
          ))}
        </div>

        {tab === "overview" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
              <h4 className="mb-3 text-sm font-black text-black">Buying pattern</h4>
              <dl className="space-y-2 text-xs">
                {[
                  ["First bill", fmtDate(selected.firstAt)],
                  ["Last bill", fmtDate(selected.lastAt)],
                  ["Buys every", avgGap > 0 ? `${avgGap} days on average` : "—"],
                  ["Average bill", inr(avgBill)],
                  ["Average kg per bill", liveSales.length ? kgText(selected.kg / liveSales.length) : "—"],
                  ["Most bought", productRows[0] ? `${productRows[0].name} (${kgText(productRows[0].kg)})` : "—"],
                  ["Open advances", String(advances.filter((b) => b.status === "Advance open" || b.status === "Advance ready").length)],
                  ["Unpaid credit bills", String(credits.filter((b) => b.status === "Credit due").length)],
                  ["Coupons used", coupons.length ? coupons.map((b) => b.coupon).join(", ") : "—"],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3 border-b border-black/5 pb-1.5">
                    <dt className="font-semibold text-black/55">{k}</dt>
                    <dd className="text-right font-bold text-black">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
              <h4 className="mb-3 text-sm font-black text-black">Recent bills</h4>
              {selected.bills.length === 0 ? (
                <p className="text-xs font-semibold text-black/50">No bills yet.</p>
              ) : (
                <ul className="divide-y divide-black/5 text-xs">
                  {selected.bills.slice(0, 6).map((b) => (
                    <li key={`${b.kind}-${b.id}`} className="flex items-center justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold">{b.invoice}</div>
                        <div className="truncate text-[11px] text-black/50">
                          {fmtDate(b.date)} · {b.lines.map((l) => `${l.name} ${r3(l.kg)} kg`).join(", ")}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-bold tabular-nums">{inr(b.total)}</div>
                        <span className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${STATUS_STYLE[b.status]}`}>{b.status}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {tab === "purchases" && (
          <section className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
            <h4 className="px-5 pt-5 pb-1 text-sm font-black text-black">Purchase history</h4>
            <p className="px-5 pb-3 text-[11px] text-black/50">Tap a bill to see every item, weight, rate, discount, GST and payment.</p>
            {billSearch}
            {billTable(sales, "No bills yet.")}
          </section>
        )}

        {tab === "products" && (
          <section className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
            <h4 className="px-5 pt-5 pb-3 text-sm font-black text-black">Products bought</h4>
            {productRows.length === 0 ? (
              <p className="px-5 pb-5 text-xs font-semibold text-black/50">Nothing bought yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-y border-black/10 bg-black/[0.02] text-left text-[10px] font-black uppercase tracking-wider text-black/60">
                      <th className="px-5 py-2">Product</th>
                      <th className="px-3 py-2 text-right">Kg bought</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2 text-right">Avg rate / kg</th>
                      <th className="px-3 py-2 text-right">Last rate / kg</th>
                      <th className="px-3 py-2 text-right">Times bought</th>
                      <th className="px-5 py-2">Last bought</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5">
                    {productRows.map((p) => (
                      <tr key={p.name}>
                        <td className="px-5 py-2 font-bold">{p.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{kgText(p.kg)}</td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums">{inr(p.amount)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{p.kg ? inr(p.amount / p.kg) : "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(p.lastRate)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{p.bills}</td>
                        <td className="px-5 py-2">{fmtDate(p.last)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === "advances" && (
          <section className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
            <h4 className="px-5 pt-5 pb-1 text-sm font-black text-black">Advance orders</h4>
            <p className="px-5 pb-3 text-[11px] text-black/50">
              Advance paid, delivery date, balance to collect and the final bill each advance became.
            </p>
            {billSearch}
            {billTable(advances, "No advance orders.")}
          </section>
        )}

        {tab === "credit" && (
          <div className="space-y-4">
            <section className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
              <h4 className="px-5 pt-5 pb-1 text-sm font-black text-black">Credit bills</h4>
              <p className="px-5 pb-3 text-[11px] text-black/50">
                Outstanding now: <strong className={selected.outstanding > 0 ? "text-rose-700" : ""}>{inr(selected.outstanding)}</strong>
              </p>
              {billSearch}
              {billTable(credits, "No credit bills.")}
            </section>
            <section className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
              <h4 className="mb-3 text-sm font-black text-black">Payments received by mode</h4>
              {modeMap.size === 0 ? (
                <p className="text-xs font-semibold text-black/50">No payments yet.</p>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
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
            <h4 className="mb-1 text-sm font-black text-black">Customer-wise rates ({label})</h4>
            <p className="mb-3 text-xs text-black/55">
              These rates replace the {label.toLowerCase()} list rate whenever you bill this customer on the {label} counter.
            </p>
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

  const chips: [Status, string][] = [
    ["all", "All"],
    ["due", "Credit due"],
    ["advance", "Open advance"],
    ["rates", "Special rates"],
    ["gst", "Has GST no."],
    ["new", "New (30 days)"],
    ["inactive", "Not seen 30+ days"],
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {tile(Users, filtersOn ? "Customers shown" : `${label} customers`, String(totals.count))}
        {tile(IndianRupee, "Total billed", inr(totals.billed))}
        {tile(Package, "Kg bought", kgText(totals.kg))}
        {tile(Wallet, "Outstanding", inr(totals.outstanding), totals.outstanding > 0 ? "text-rose-700" : "")}
        {tile(CalendarClock, "Advance held", inr(totals.advanceHeld))}
      </div>

      {/* Filters */}
      <div className="space-y-3 rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
        <div className="flex flex-col lg:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-black/40" />
            <input
              className="w-full rounded-xl border border-black/10 bg-white py-2.5 pl-9 pr-3 text-sm font-semibold outline-none focus:border-[#2F6FED]"
              placeholder="Search name, mobile, GST no., address or bill no."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select className={control} value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
            <option value="recent">Sort: Most recent</option>
            <option value="oldest">Sort: Longest since last bill</option>
            <option value="billed">Sort: Highest billed</option>
            <option value="kg">Sort: Most kg bought</option>
            <option value="bills">Sort: Most bills</option>
            <option value="outstanding">Sort: Highest outstanding</option>
            <option value="name">Sort: Name A–Z</option>
          </select>
          <button
            type="button"
            onClick={exportAll}
            disabled={list.length === 0}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-black/10 bg-white px-3 py-2.5 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 disabled:opacity-40 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Excel
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select className={control} value={period} onChange={(e) => setPeriod(e.target.value as Period)} title="Customers who bought in this period">
            <option value="all">Bought: any time</option>
            <option value="7">Bought: last 7 days</option>
            <option value="30">Bought: last 30 days</option>
            <option value="90">Bought: last 3 months</option>
            <option value="365">Bought: last 12 months</option>
            <option value="custom">Bought: between dates…</option>
          </select>
          {period === "custom" && (
            <>
              <input type="date" className={control} value={fromDate} onChange={(e) => setFromDate(e.target.value)} aria-label="From date" />
              <span className="text-xs font-bold text-black/40">to</span>
              <input type="date" className={control} value={toDate} onChange={(e) => setToDate(e.target.value)} aria-label="To date" />
            </>
          )}
          <select className={control} value={productFilter} onChange={(e) => setProductFilter(e.target.value)} title="Customers who bought this product">
            <option value="">Product: any</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                Bought {p.name}
              </option>
            ))}
          </select>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-black/40">Min ₹</span>
            <input
              type="number"
              min="0"
              className={`${control} w-36 pl-12`}
              placeholder="billed"
              value={minBilled}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setMinBilled(e.target.value)}
            />
          </div>
          {filtersOn && (
            <button
              type="button"
              onClick={clearFilters}
              className="flex items-center gap-1 rounded-xl px-3 py-2 text-[11px] font-black uppercase tracking-wider text-rose-700 hover:bg-rose-50 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" /> Clear filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {chips.map(([key, text]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatus(key)}
              className={`rounded-full border px-3 py-1.5 text-[11px] font-black transition-colors cursor-pointer ${
                status === key ? "border-[#002A9A] bg-[#002A9A] text-white" : "border-black/10 bg-white text-black/65 hover:bg-black/5"
              }`}
            >
              {text}
              <span className={`ml-1.5 rounded-full px-1.5 text-[10px] ${status === key ? "bg-white/20" : "bg-black/5"}`}>{counts[key]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
        {list.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm font-semibold text-black/50">
            {customers.length === 0
              ? `No ${label.toLowerCase()} customers yet. They appear here after their first ${label.toLowerCase()} bill.`
              : "No customers match these filters."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-black/10 bg-black/[0.02] text-left text-[10px] font-black uppercase tracking-wider text-black/60">
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-3 py-3 text-right">Bills</th>
                  <th className="px-3 py-3 text-right">Kg bought</th>
                  <th className="px-3 py-3 text-right">Total billed</th>
                  <th className="px-3 py-3 text-right">Outstanding</th>
                  <th className="px-3 py-3 text-right">Advances</th>
                  <th className="px-3 py-3 text-right">Special rates</th>
                  <th className="px-5 py-3">Last bill</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {list.map((c) => {
                  const adv = openAdvances(c);
                  return (
                    <tr key={c.phone} onClick={() => openCustomer(c.phone)} className="cursor-pointer hover:bg-[#F7F9FE]">
                      <td className="px-5 py-3">
                        <div className="font-bold text-black">{c.name || "Unnamed customer"}</div>
                        <div className="text-[10px] font-semibold text-black/50">
                          +91 {c.phone}
                          {c.partyGst ? ` · GST ${c.partyGst}` : ""}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{c.bills.filter((b) => b.kind === "bill" && b.status !== "Cancelled").length}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{c.kg ? r3(c.kg).toLocaleString("en-IN", { maximumFractionDigits: 3 }) : "—"}</td>
                      <td className="px-3 py-3 text-right font-bold tabular-nums">{inr(c.billed)}</td>
                      <td className={`px-3 py-3 text-right tabular-nums ${c.outstanding > 0 ? "font-bold text-rose-700" : "text-black/40"}`}>
                        {c.outstanding > 0 ? inr(c.outstanding) : "—"}
                      </td>
                      <td className={`px-3 py-3 text-right tabular-nums ${adv ? "font-bold text-amber-700" : "text-black/40"}`}>
                        {adv ? `${adv} open · ${inr(c.advanceHeld)}` : "—"}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{rateCount(c.phone) || "—"}</td>
                      <td className="px-5 py-3">{fmtDate(c.lastAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
