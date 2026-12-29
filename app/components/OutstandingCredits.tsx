"use client";

import { realCustomerName, saleCustomerName } from "@/lib/customerName";
import UserRoleFilter from "@/app/components/UserRoleFilter";
import GstFilter, { matchesGstFilter, type GstFilterValue } from "@/app/components/GstFilter";
import CreatedByBadge from "@/app/components/CreatedByBadge";
import { matchesRoleFilter, type RoleFilter } from "@/lib/userRole";
import ExportButton, { SubtitleWithExport } from "@/app/components/ExportButton";
import DateParts from "@/app/components/DateParts";
import { localIso, todayIST } from "@/lib/istDate";
import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Wallet,
  CheckCircle2,
  AlertTriangle,
  IndianRupee,
  Eye,
  Printer,
  Download,
  MessageCircle,
  Trash2,
  Search,
  History,
  Calendar,
  Clock,
  ArrowUpDown,
} from "lucide-react";
import { OrderWithRelations } from "@/lib/types";
import { recordCreditPayment, updateCreditDueDate } from "@/app/pos/actions";

import { ORDER_STATUS, STATUS } from "@/lib/orderStatus";
import { normalizeOrder, waLink } from "@/lib/normalizeOrder";
import { metaToOrderFields } from "@/lib/orderMeta";
import { formatINR } from "@/lib/money";
import { BRAND_EN } from "@/lib/brand";
import { toast } from "@/lib/toast";
import { type SettlementPayment } from "@/lib/completeOrder";
import SettlePaymentModal from "@/app/components/SettlePaymentModal";
import SettledBillPopup from "@/app/components/SettledBillPopup";
import { calculateOrderTotals } from "@/lib/orderTotals";

export interface OutstandingCreditsProps {
  orders: OrderWithRelations[];
  onViewInvoice?: (invoiceId: string) => void;
  onPrintInvoice?: (invoiceId: string) => void;
  onDeleteOrder?: (orderId: string) => void;
  onOrdersUpdated?: () => void;
  /** View only (Sales login): no collecting payments and no due date changes. The server refuses both too. */
  readOnly?: boolean;
}

type DatePreset = "today" | "week" | "month" | "year" | "all" | "custom";

function toDaysOverdue(dueDate: string | null | undefined): number {
  if (!dueDate) return 0;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(`${dueDate}T00:00:00`);
  if (isNaN(due.getTime())) return 0;
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((today.getTime() - due.getTime()) / msPerDay);
}

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatCurrency(num: number | undefined | null): string {
  return "₹ " + Number(num || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getPresetRange(preset: "today" | "week" | "month" | "year"): { from: string; to: string } {
  const now = new Date();
  const toStr = todayIST(now);

  if (preset === "today") {
    return { from: toStr, to: toStr };
  }
  if (preset === "week") {
    const d = new Date(now);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(d.setDate(diff));
    return { from: localIso(monday), to: toStr };
  }
  if (preset === "month") {
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: localIso(firstDay), to: toStr };
  }
  if (preset === "year") {
    const firstDay = new Date(now.getFullYear(), 0, 1);
    return { from: localIso(firstDay), to: toStr };
  }
  return { from: "", to: "" };
}

export default function OutstandingCredits({
  orders,
  onViewInvoice,
  onPrintInvoice,
  onDeleteOrder,
  onOrdersUpdated,
  readOnly = false,
}: OutstandingCreditsProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"outstanding" | "history">("outstanding");
  const [search, setSearch] = useState("");
  const [searchName, setSearchName] = useState("");
  const [searchPhone, setSearchPhone] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("ALL");
  const [gstFilter, setGstFilter] = useState<GstFilterValue>("ALL");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [pendingSettle, setPendingSettle] = useState<any | null>(null);
  const [settledBill, setSettledBill] = useState<any | null>(null);
  const [savingDueDateId, setSavingDueDateId] = useState<string | null>(null);
  const [localOverrides, setLocalOverrides] = useState<
    Record<string, { status?: string; credit_status?: "outstanding" | "paid"; credit_due_date?: string; credit_paid_at?: string }>
  >({});

  // Combine live orders with optimistic local overrides and full normalization
  const effectiveOrders = useMemo(() => {
    return (orders || []).map((raw) => {
      const o = normalizeOrder(raw) as any;
      const override = localOverrides[o.id];
      if (!override) return o;
      return {
        ...o,
        status: override.status !== undefined ? override.status : o.status,
        credit_status: override.credit_status !== undefined ? override.credit_status : o.credit_status,
        credit_due_date: override.credit_due_date !== undefined ? override.credit_due_date : o.credit_due_date,
        due_date: override.credit_due_date !== undefined ? override.credit_due_date : o.due_date,
        credit_paid_at: override.credit_paid_at !== undefined ? override.credit_paid_at : o.credit_paid_at,
      };
    });
  }, [orders, localOverrides]);

  // Outstanding vs Paid Orders (Derived strictly from rows)
  const allOutstanding = useMemo(() => {
    return effectiveOrders
      .filter((o) => {
        const isCredit = Boolean(
          o.is_credit ||
          String(o.payment_mode || o.payment_method || '').toUpperCase() === "CREDIT" ||
          o.credit_status
        );
        if (!isCredit) return false;
        return String(o.status || '').toUpperCase() !== ORDER_STATUS.COMPLETED && o.credit_status !== "paid";
      })
      .sort((a, b) => (a.credit_due_date || a.due_date || "9999-99-99").localeCompare(b.credit_due_date || b.due_date || "9999-99-99"));
  }, [effectiveOrders]);

  const allHistory = useMemo(() => {
    return effectiveOrders
      .filter((o) => {
        const isCredit = Boolean(
          o.is_credit ||
          String(o.payment_mode || o.payment_method || '').toUpperCase() === "CREDIT" ||
          o.credit_status
        );
        if (!isCredit) return false;
        return String(o.status || '').toUpperCase() === ORDER_STATUS.COMPLETED || o.credit_status === "paid";
      })
      .sort((a, b) => (b.credit_paid_at || b.created_at || "").localeCompare(a.credit_paid_at || a.created_at || ""));
  }, [effectiveOrders]);

  // Period pills filter by their own range; the From / To boxes stay empty (dd-mm-yyyy) until a date is picked.
  const applyDatePreset = (preset: DatePreset) => {
    setFromDate("");
    setToDate("");
    setDatePreset(preset);
  };

  const matchesSearch = (o: OrderWithRelations, query: string) => {
    const q = query.trim().replace(/^#/, "").toLowerCase();
    const n = searchName.trim().toLowerCase();
    const p = searchPhone.replace(/\D/g, "");
    const r = o as OrderWithRelations & Record<string, unknown>;
    const inv = [r.invoice_number, r.invoice_no, r.invoiceNo, r.order_id, r.id].filter(Boolean).join(" ").toLowerCase();
    if (q && !inv.includes(q)) return false;
    if (n && !saleCustomerName(o.customer_name).toLowerCase().includes(n)) return false;
    if (p && !(o.customer_phone || "").replace(/\D/g, "").includes(p)) return false;
    if (!matchesRoleFilter(r.created_by, roleFilter)) return false;
    if (!matchesGstFilter(o, gstFilter)) return false;
    return true;
  };

  const matchesDate = (o: OrderWithRelations) => {
    const range =
      datePreset === "today" || datePreset === "week" || datePreset === "month" || datePreset === "year"
        ? getPresetRange(datePreset)
        : { from: fromDate, to: toDate };
    if (!range.from && !range.to) return true;
    const saleDateStr = (o.bill_date || o.created_at || "").split("T")[0];
    if (range.from && saleDateStr < range.from) return false;
    if (range.to && saleDateStr > range.to) return false;
    return true;
  };

  const filteredOutstanding = useMemo(() => {
    return allOutstanding
      .filter((o) => matchesSearch(o, search))
      .filter(matchesDate)
      .map((o) => ({
        ...o,
        daysOverdue: toDaysOverdue(o.credit_due_date),
      }));
  }, [allOutstanding, search, searchName, searchPhone, roleFilter, gstFilter, fromDate, toDate, datePreset]);

  const filteredHistory = useMemo(() => {
    return allHistory.filter((o) => matchesSearch(o, search)).filter(matchesDate);
  }, [allHistory, search, searchName, searchPhone, roleFilter, gstFilter, fromDate, toDate, datePreset]);

  // Export CSV: every row of the active tab (Outstanding or Settled History) that passes the
  // current search / period / date filters — the same rows the table shows, not just one page.
  const exportCSV = () => {
    const isOutstanding = activeTab === "outstanding";
    const list = isOutstanding ? filteredOutstanding : filteredHistory;
    if (list.length === 0) {
      toast.error(isOutstanding ? "No outstanding credit bills to export for the current filters." : "No settled credit bills to export for the current filters.");
      return;
    }
    const ymd = (v: string | null | undefined) => {
      if (!v) return "";
      const d = new Date(v);
      return isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    };
    const headers = isOutstanding
      ? ["Invoice No", "Bill Date", "Customer Name", "Mobile", "Total Bill Amount", "Paid Amount", "Outstanding Amount", "Due Date", "Days Overdue"]
      : ["Invoice No", "Bill Date", "Customer Name", "Mobile", "Total Bill Amount", "Paid Amount", "Outstanding Amount", "Due Date", "Settled On"];
    const rows = list.map((o) => {
      const t = calculateOrderTotals(o);
      return [
        o.invoice_number || o.invoice_no || o.invoiceNo || o.order_id || `#INV-${String(o.id).slice(0, 8).toUpperCase()}`,
        ymd(o.bill_date || o.created_at),
        saleCustomerName(o.customer_name),
        o.customer_phone || "",
        t.total.toFixed(2),
        t.paid.toFixed(2),
        t.balance.toFixed(2),
        o.credit_due_date || "",
        isOutstanding ? (o.daysOverdue > 0 ? String(o.daysOverdue) : "0") : ymd(o.credit_paid_at || o.bill_date),
      ];
    });
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    // BOM so Excel opens the file as UTF-8.
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${isOutstanding ? "Outstanding_Credits" : "Settled_Credits"}_${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Metric KPI Cards Calculation (respects active date/period filters)
  const totalReceived = useMemo(() => {
    return [...filteredHistory, ...filteredOutstanding].reduce((sum, o) => sum + calculateOrderTotals(o).paid, 0);
  }, [filteredHistory, filteredOutstanding]);

  const totalOutstanding = useMemo(() => {
    return filteredOutstanding.reduce((sum, o) => sum + calculateOrderTotals(o).balance, 0);
  }, [filteredOutstanding]);

  const totalCreditBilled = totalReceived + totalOutstanding;
  const totalBillsCount = filteredHistory.length + filteredOutstanding.length;

  const overdueList = useMemo(() => {
    return filteredOutstanding.filter((o) => toDaysOverdue(o.credit_due_date) > 0);
  }, [filteredOutstanding]);

  const totalOverdue = useMemo(() => {
    return overdueList.reduce((sum, o) => sum + calculateOrderTotals(o).balance, 0);
  }, [overdueList]);

  // Mark as Paid
  const handleMarkAsPaid = (order: any) => setPendingSettle(order);

  const doSettle = async (order: any, payment: SettlementPayment) => {
    const norm = normalizeOrder(order);
    if (!norm) return;
    setPendingSettle(null);

    const rowKey = order.id || norm.id;
    setSettlingId(rowKey);
    const nowIso = new Date().toISOString();

    try {
      const { order: updated, error } = await recordCreditPayment(norm.id || rowKey, payment);
      if (error || !updated) throw new Error(error || "The payment could not be saved.");
      const settledId = updated.id || norm.id || rowKey;

      if (String(updated.status || "").toUpperCase() !== STATUS.COMPLETED) {
        // Part payment: the bill stays here, under the same invoice number, with the smaller balance.
        if (onOrdersUpdated) await onOrdersUpdated();
        toast.success(`Payment saved. Balance due ₹${formatINR(Number(updated.balance_due) || 0)}`);
        return;
      }

      setLocalOverrides((prev) => ({
        ...prev,
        [rowKey]: {
          status: STATUS.COMPLETED,
          credit_status: "paid",
          credit_paid_at: nowIso,
        },
        [settledId]: {
          status: STATUS.COMPLETED,
          credit_status: "paid",
          credit_paid_at: nowIso,
        },
      }));

      // Show the "Bill Generated" popup for the now-paid bill
      try {
        setSettledBill(normalizeOrder({ ...norm, ...updated, ...metaToOrderFields(updated).fields, items: norm.items, order_items: norm.items }));
      } catch {}

      router.refresh();
      if (onOrdersUpdated) await onOrdersUpdated();
      toast.success('Marked as paid');
    } catch (err: any) {
      console.error("Failed to save the credit payment:", err);
      toast.error(`Payment not saved: ${err?.message || err}`);
    } finally {
      setSettlingId(null);
    }
  };

  // Due Date Change
  const handleDueDateChange = async (order: any, newDate: string) => {
    const norm = normalizeOrder(order);
    if (!norm) return;
    const rowKey = order.id || norm.id;
    if (!newDate || newDate === norm.credit_due_date) return;
    setSavingDueDateId(rowKey);

    setLocalOverrides((prev) => ({
      ...prev,
      [rowKey]: {
        ...prev[rowKey],
        credit_due_date: newDate,
      },
    }));

    try {
      await updateCreditDueDate(norm.id || rowKey, newDate);

      if (onOrdersUpdated) await onOrdersUpdated();
      toast.success('Due date updated');
    } catch (err: any) {
      console.error("Failed to update due date:", err);
      toast.error(`Failed to update due date: ${err?.message || err}`);
      setLocalOverrides((prev) => {
        const next = { ...prev };
        delete next[rowKey];
        return next;
      });
    } finally {
      setSavingDueDateId(null);
    }
  };

  // WhatsApp Reminder / Settlement share
  const handleWhatsAppShare = (order: any) => {
    const norm = normalizeOrder(order);
    const phone = norm.customerPhone || norm.phone || "";
    const orderId = norm.invoiceNo || norm.invoice_no || norm.id;
    const balance = norm.balance;
    const balanceFormatted = formatINR(balance);

    const dueStr = norm.credit_due_date || norm.due_date;
    const dueText = dueStr ? ` The payment is due on ${formatDate(String(dueStr))}.` : "";
    const message = `Hello${realCustomerName(norm.customerName) ? ` ${realCustomerName(norm.customerName)}` : ""},\nThis is a friendly reminder from ${BRAND_EN} regarding your pending credit invoice #${orderId} for ₹${balanceFormatted}.${dueText}\nThank you!`;
    const link = waLink(phone, message);
    if (!link) {
      toast.error("No valid phone number for this customer");
      return;
    }
    window.open(link, "_blank", "noopener,noreferrer");
  };

  /** Under the amount still due: what a part-paid bill has received so far. */
  const paidSoFar = (order: OrderWithRelations) => {
    const t = calculateOrderTotals(order);
    return t.paid > 0 ? (
      <p className="text-[10px] font-bold text-black">
        Paid {formatCurrency(t.paid)} of {formatCurrency(t.total)}
      </p>
    ) : null;
  };

  // KPI Card Config
  const kpiCards = [
    {
      label: "Amount Received",
      value: formatCurrency(totalReceived),
      subtext: `${filteredHistory.length} Settled Invoices`,
      icon: CheckCircle2,
      textColor: "text-emerald-600",
      bgColor: "bg-emerald-50",
      borderColor: "border-emerald-200",
      iconBg: "bg-[#DCFCE7] text-[#16A34A]",
    },
    {
      label: "Outstanding Balance",
      value: formatCurrency(totalOutstanding),
      subtext: `${filteredOutstanding.length} Pending Credit Bills`,
      icon: IndianRupee,
      textColor: "text-shop",
      bgColor: "bg-[#E6EEFD]/70",
      borderColor: "border-[#2F6FED]/20",
      iconBg: "bg-[#FEF3C7] text-[#002A9A]",
    },
    {
      label: "Total Credit Billed",
      value: formatCurrency(totalCreditBilled),
      subtext: `${totalBillsCount} Total Invoices`,
      icon: Wallet,
      textColor: "text-indigo-600",
      bgColor: "bg-indigo-50",
      borderColor: "border-indigo-200",
      iconBg: "bg-[#DBEAFE] text-[#2563EB]",
    },
    {
      label: "Overdue Amount",
      value: formatCurrency(totalOverdue),
      subtext: `${overdueList.length} Overdue Bills`,
      icon: AlertTriangle,
      textColor: "text-rose-600",
      bgColor: "bg-rose-50",
      borderColor: "border-rose-200",
      iconBg: "bg-[#FEE2E2] text-[#DC2626]",
    },
  ];

  const pendingNorm = pendingSettle ? normalizeOrder(pendingSettle) : null;
  const pendingBalance = pendingNorm ? calculateOrderTotals(pendingNorm).balance : 0;

  const exportTitle = activeTab === "outstanding" ? "Download the outstanding credit bills as CSV" : "Download the settled credit bills as CSV";

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      <SettlePaymentModal
        open={Boolean(pendingSettle)}
        title={`Settle #${pendingNorm?.invoiceNo || pendingNorm?.invoice_no || ""}${pendingNorm?.customer_name ? ` · ${pendingNorm.customer_name}` : ""}`}
        balance={pendingBalance}
        order={pendingNorm}
        onClose={() => setPendingSettle(null)}
        onConfirm={(pay) => void doSettle(pendingSettle, pay)}
      />
      <SettledBillPopup
        order={settledBill}
        onClose={() => setSettledBill(null)}
        onView={onViewInvoice ? (o) => onViewInvoice(o.id) : undefined}
        onPrint={onPrintInvoice ? (o) => onPrintInvoice(o.id) : undefined}
      />
      {/* ── HEADER (matches Advance Orders) ── */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
        <div className="max-sm:w-full">
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">Outstanding Credits</h2>
          <SubtitleWithExport exportButton={<ExportButton onClick={exportCSV} title={exportTitle} phone />}>Track credit bills, payment dues and settlements</SubtitleWithExport>
        </div>

        <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
          <div className="flex flex-wrap 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl p-1.5 gap-0.5 shadow-xs max-w-full max-sm:grid max-sm:w-full max-sm:grid-cols-3">
            <span className="text-[9px] font-black text-black uppercase tracking-wider px-2 max-sm:text-center">Period:</span>
            {(
              [
                ["all", "All Time"],
                ["today", "Today"],
                ["week", "This Week"],
                ["month", "This Month"],
                ["year", "This Year"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => applyDatePreset(val)}
                className={`px-2.5 py-1.5 max-sm:py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                  datePreset === val ? "bg-[#002A9A] text-white shadow-sm" : "text-black hover:bg-black/5"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl px-3 py-2 gap-3 shadow-xs max-sm:w-full max-sm:justify-between max-sm:px-3.5 max-sm:py-2.5">
            <label className="flex items-center gap-1.5">
              <span className="text-[9px] font-black uppercase tracking-wider text-black">From:</span>
              <DateParts value={fromDate} onChange={(v: string) => {
                  setFromDate(v);
                  setDatePreset("custom");
                }} />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-[9px] font-black uppercase tracking-wider text-black">To:</span>
              <DateParts value={toDate} onChange={(v: string) => {
                  setToDate(v);
                  setDatePreset("custom");
                }} />
            </label>
          </div>

          <ExportButton onClick={exportCSV} title={exportTitle} />
        </div>
      </div>

      {/* ── STAT CARDS ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="bg-white border border-black/10 rounded-2xl px-3.5 sm:px-4 py-4 shadow-sm flex justify-between items-center gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-black text-[#002A9A] uppercase tracking-wider sm:truncate">{card.label}</p>
                <p className="text-xl font-black text-black mt-1.5">{card.value}</p>
                <p className="text-[10px] font-semibold text-black/65 mt-0.5">{card.subtext}</p>
              </div>
              <div className={`w-10 h-10 rounded-lg border border-black/5 flex items-center justify-center shrink-0 max-sm:hidden ${card.iconBg}`}>
                <Icon className="w-5 h-5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── FILTER CARD (matches Advance Orders) ── */}
      <div className="bg-white border border-black/10 rounded-2xl p-4 sm:p-5 shadow-sm grid grid-cols-2 lg:grid-cols-6 gap-3 sm:gap-4">
        <label className="block max-sm:col-span-2">
          <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Search Invoice No</span>
          <div className="relative">
            <Search className="w-4 h-4 text-black/65 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="e.g. INV-..."
              className="w-full bg-white border border-black/10 rounded-xl pl-9 pr-3 py-2.5 text-xs font-semibold focus:outline-none focus:border-[#2F6FED]"
            />
          </div>
        </label>
        <label className="block">
          <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Customer Name</span>
          <input
            type="text"
            value={searchName}
            onChange={(e) => setSearchName(e.target.value)}
            placeholder="Search name..."
            className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold focus:outline-none focus:border-[#2F6FED]"
          />
        </label>
        <label className="block">
          <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Customer Phone</span>
          <input
            type="text"
            value={searchPhone}
            onChange={(e) => setSearchPhone(e.target.value)}
            placeholder="Search phone..."
            className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold focus:outline-none focus:border-[#2F6FED]"
          />
        </label>
        <label className="block">
          <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Credit Status</span>
          <select
            value={activeTab}
            onChange={(e) => setActiveTab(e.target.value as "outstanding" | "history")}
            className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:border-[#2F6FED] cursor-pointer"
          >
            <option value="outstanding">Outstanding ({filteredOutstanding.length})</option>
            <option value="history">Settled History ({filteredHistory.length})</option>
          </select>
        </label>
        <UserRoleFilter value={roleFilter} onChange={setRoleFilter} />
        <GstFilter value={gstFilter} onChange={setGstFilter} />
      </div>

      {/* ── TAB 1: OUTSTANDING TABLE ── */}
      {activeTab === "outstanding" && (
        <div className="bg-white border border-black/10 rounded-2xl overflow-hidden shadow-sm">
          {filteredOutstanding.length === 0 ? (
            <div className="p-10 text-center">
              <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <p className="text-sm font-black text-gray-900">
                {search || searchName || searchPhone || fromDate || toDate || datePreset !== "all" || roleFilter !== "ALL"
                  ? "No outstanding credit bills match your filters."
                  : "All credit invoices have been settled!"}
              </p>
              <p className="text-xs font-medium text-gray-500 mt-1">
                New credit sales recorded at the billing counter will appear here automatically.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Card List */}
              <div className="xl:hidden divide-y divide-gray-100">
                {filteredOutstanding.map((order) => {
                  const isOverdue = order.daysOverdue > 0;
                  const isDueToday = order.daysOverdue === 0;

                  return (
                    <div key={order.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-col items-start gap-1"><p className="font-black text-gray-900 text-sm">{saleCustomerName(order.customer_name)}</p><CreatedByBadge role={order.created_by} /></div>
                          <p className="text-xs font-bold text-black mt-0.5">
                            {order.invoice_number || order.invoice_no || order.invoiceNo || order.order_id || `#INV-${String(order.id).slice(0, 8).toUpperCase()}`} • {order.customer_phone || "No phone"}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-black text-rose-600 text-base">{formatCurrency(calculateOrderTotals(order).balance)}</p>
                          {paidSoFar(order)}
                        </div>
                      </div>

                      <div className="flex items-center flex-wrap gap-2 text-xs">
                        <span className="text-[11px] font-semibold text-gray-500">
                          Sale: {formatDate(order.bill_date || order.created_at)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-bold text-gray-500">Due:</span>
                          {readOnly ? (
                            <span className="font-bold text-black">{formatDate(order.credit_due_date)}</span>
                          ) : (
                          <DateParts
                            value={order.credit_due_date || ""}
                            disabled={savingDueDateId === order.id}
                            onChange={(v: string) => void handleDueDateChange(order, v)}
                            className={`px-2 py-0.5 rounded-md text-xs font-bold border cursor-pointer outline-none ${
                              isOverdue
                                ? "bg-rose-50 text-rose-700 border-rose-300"
                                : isDueToday
                                ? "bg-amber-50 text-amber-800 border-amber-300"
                                : "bg-gray-50 text-gray-700 border-gray-200"
                            }`}
                          />
                          )}
                        </div>
                        {(isOverdue || isDueToday) && (
                          <span
                            className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                              isOverdue ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {isOverdue ? `${order.daysOverdue}d overdue` : "due today"}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-50">
                        <div className="flex items-center gap-1">
                          {onViewInvoice && (
                            <button
                              onClick={() => onViewInvoice(order.id)}
                              className="p-2 text-gray-600 hover:text-black bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors cursor-pointer"
                              title="View order details"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          )}
                          {onPrintInvoice && (
                            <button
                              onClick={() => onPrintInvoice(order.id)}
                              className="p-2 text-amber-600 bg-amber-50 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer"
                              title="Print Receipt"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            onClick={() => handleWhatsAppShare(order)}
                            className="p-2 text-emerald-600 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer"
                            title="Send WhatsApp Reminder"
                          >
                            <MessageCircle className="w-4 h-4" />
                          </button>
                          {onDeleteOrder && (
                            <button
                              onClick={() => {
                                if (window.confirm(`Delete order #${order.id}?`)) {
                                  onDeleteOrder(order.id);
                                }
                              }}
                              className="p-2 text-rose-600 bg-rose-50 hover:bg-rose-100 rounded-lg transition-colors cursor-pointer"
                              title="Delete Order"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>

                        {!readOnly && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAsPaid(order)}
                          disabled={Boolean(settlingId && (settlingId === order.id || settlingId === order.invoiceNo || settlingId === order.invoice_no))}
                          className="bg-[#002A9A] hover:bg-[#001F73] text-white font-black uppercase tracking-wider px-3 h-8 rounded-lg transition-colors text-[10px] shadow-sm inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{settlingId && (settlingId === order.id || settlingId === order.invoiceNo || settlingId === order.invoice_no) ? "Saving..." : "Mark as Paid"}</span>
                        </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden xl:block overflow-x-auto">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="border-b border-black/10 text-[11px] font-black text-black uppercase tracking-wider select-none">
                    <tr>
                      <th className="px-4 max-[1439px]:px-2 py-4">Invoice #</th>
                      <th className="px-4 max-[1439px]:px-2 py-4">Customer</th>
                      <th className="px-4 max-[1439px]:px-2 py-4">Sale Date</th>
                      <th className="px-4 max-[1439px]:px-2 py-4">Due Date</th>
                      <th className="px-4 max-[1439px]:px-2 py-4 text-right">Amount</th>
                      <th className="px-4 max-[1439px]:px-2 py-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5">
                    {filteredOutstanding.map((order) => {
                      const isOverdue = order.daysOverdue > 0;
                      const isDueToday = order.daysOverdue === 0;

                      return (
                        <tr key={order.id} className="hover:bg-[#F8FAFD] transition-colors">
                          <td className="px-4 max-[1439px]:px-2 py-4 font-medium text-black">
                            {order.invoice_number || order.invoice_no || order.invoiceNo || order.order_id || `#INV-${String(order.id).slice(0, 8).toUpperCase()}`}
                            <CreatedByBadge role={order.created_by} className="mt-1 flex w-fit" />
                          </td>
                          <td className="px-4 max-[1439px]:px-2 py-4">
                            <div className="min-w-28 whitespace-normal break-words font-bold text-black text-xs">{saleCustomerName(order.customer_name)}</div>
                            <div className="font-mono text-[10px] text-black/70 font-bold">{order.customer_phone || "—"}</div>
                          </td>
                          <td className="px-4 max-[1439px]:px-2 py-4 font-black text-black">
                            {formatDate(order.bill_date || order.created_at)}
                          </td>
                          <td className="px-4 max-[1439px]:px-2 py-4">
                            <div className="flex items-center gap-2 max-[1439px]:flex-col max-[1439px]:items-start max-[1439px]:gap-1">
                              {readOnly ? (
                                <span className="font-bold text-black">{formatDate(order.credit_due_date)}</span>
                              ) : (
                              <DateParts
                                value={order.credit_due_date || ""}
                                disabled={savingDueDateId === order.id}
                                onChange={(v: string) => void handleDueDateChange(order, v)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer outline-none transition-all ${
                                  isOverdue
                                    ? "bg-rose-50 text-rose-700 border-rose-300"
                                    : isDueToday
                                    ? "bg-amber-50 text-amber-800 border-amber-300"
                                    : "bg-gray-50 text-gray-700 border-gray-200 focus:border-[#2F6FED]"
                                }`}
                              />
                              )}
                              {(isOverdue || isDueToday) && (
                                <span
                                  className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                                    isOverdue ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"
                                  }`}
                                >
                                  {isOverdue ? `${order.daysOverdue}d overdue` : "today"}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 max-[1439px]:px-2 py-4 text-right font-black text-rose-600 text-sm">
                            {formatCurrency(calculateOrderTotals(order).balance)}
                            {paidSoFar(order)}
                          </td>
                          <td className="px-4 max-[1439px]:px-2 py-4">
                            <div className="flex items-center justify-center gap-1.5">
                              {onViewInvoice && (
                                <button
                                  type="button"
                                  onClick={() => onViewInvoice(order.id)}
                                  className="flex items-center justify-center w-8 h-8 bg-black/5 hover:bg-black/10 text-black rounded-lg transition-colors cursor-pointer"
                                  title="View order details"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                              )}
                              {onPrintInvoice && (
                                <button
                                  type="button"
                                  onClick={() => onPrintInvoice(order.id)}
                                  className="flex items-center justify-center w-8 h-8 bg-[#2F6FED]/15 hover:bg-[#2F6FED]/30 text-[#001F73] rounded-lg transition-colors cursor-pointer"
                                  title="Print Receipt"
                                >
                                  <Printer className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleWhatsAppShare(order)}
                                className="flex items-center justify-center w-8 h-8 bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981] rounded-lg transition-colors cursor-pointer"
                                title="Send WhatsApp Payment Reminder"
                              >
                                <MessageCircle className="w-4 h-4" />
                              </button>
                              {onDeleteOrder && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (window.confirm(`Delete order #${order.id}?`)) {
                                      onDeleteOrder(order.id);
                                    }
                                  }}
                                  className="flex items-center justify-center w-8 h-8 bg-[#FEE2E2] hover:bg-[#FECACA] text-[#DC2626] rounded-lg transition-colors cursor-pointer"
                                  title="Delete Order"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                              {!readOnly && (
                              <button
                                type="button"
                                onClick={() => void handleMarkAsPaid(order)}
                                disabled={Boolean(settlingId && (settlingId === order.id || settlingId === order.invoiceNo || settlingId === order.invoice_no))}
                                className="ml-1 bg-[#002A9A] hover:bg-[#001F73] text-white font-black uppercase tracking-wider px-3 h-8 rounded-lg transition-colors text-[10px] shadow-sm inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{settlingId && (settlingId === order.id || settlingId === order.invoiceNo || settlingId === order.invoice_no) ? "Saving..." : "Mark as Paid"}</span>
                              </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── TAB 2: SETTLED HISTORY TABLE ── */}
      {activeTab === "history" && (
        <div className="bg-white border border-black/10 rounded-2xl overflow-hidden shadow-sm">
          <div className="flex items-center gap-3 px-4 py-3.5 border-b border-black/10 bg-[#E6EEFD]/60">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2F6FED]/20 text-[#001F73]"><History className="w-4 h-4" /></span>
            <div>
              <h3 className="text-[11px] font-black text-black uppercase tracking-wider">Credit Settlement History</h3>
              <p className="text-[10px] font-semibold text-black/65">All credit bills that have been marked as settled & paid</p>
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-xs font-black text-gray-500">
                {search || searchName || searchPhone || fromDate || toDate || datePreset !== "all" || roleFilter !== "ALL"
                  ? "No settled credit bills match your search criteria."
                  : "No credit bills have been settled yet."}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Card List */}
              <div className="xl:hidden divide-y divide-gray-100">
                {filteredHistory.map((order) => (
                  <div key={order.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-black text-gray-900 text-sm">{saleCustomerName(order.customer_name)}</p>
                        <p className="text-xs font-bold text-black mt-0.5">
                          {order.invoice_number || order.invoice_no || order.invoiceNo || order.order_id || `#INV-${String(order.id).slice(0, 8).toUpperCase()}`} • {order.customer_phone || "No phone"}
                        </p>
                      </div>
                      <p className="font-black text-gray-900 text-base">{formatCurrency(calculateOrderTotals(order).total)}</p>
                    </div>

                    <div className="flex items-center flex-wrap gap-2 text-xs">
                      <span className="text-[11px] font-semibold text-gray-500">
                        Sale: {formatDate(order.bill_date || order.created_at)}
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Paid on {formatDate(order.credit_paid_at || order.bill_date)}
                      </span>
                    </div>

                    <div className="flex items-center justify-end gap-1 pt-2 border-t border-gray-50">
                      {onViewInvoice && (
                        <button
                          onClick={() => onViewInvoice(order.id)}
                          className="p-2 text-gray-600 hover:text-black bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors cursor-pointer"
                          title="View order details"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      )}
                      {onPrintInvoice && (
                        <button
                          onClick={() => onPrintInvoice(order.id)}
                          className="p-2 text-amber-600 bg-amber-50 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer"
                          title="Print Receipt"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        onClick={() => handleWhatsAppShare(order)}
                        className="p-2 text-emerald-600 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer"
                        title="Share WhatsApp Receipt"
                      >
                        <MessageCircle className="w-4 h-4" />
                      </button>
                      {onDeleteOrder && (
                        <button
                          onClick={() => {
                            if (window.confirm(`Delete order #${order.id}?`)) {
                              onDeleteOrder(order.id);
                            }
                          }}
                          className="p-2 text-rose-600 bg-rose-50 hover:bg-rose-100 rounded-lg transition-colors cursor-pointer"
                          title="Delete Order"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden xl:block overflow-x-auto">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="border-b border-black/10 text-[11px] font-black text-black uppercase tracking-wider select-none">
                    <tr>
                      <th className="px-4 max-[1439px]:px-2 py-4">Invoice #</th>
                      <th className="px-4 max-[1439px]:px-2 py-4">Customer</th>
                      <th className="px-4 max-[1439px]:px-2 py-4">Sale Date</th>
                      <th className="px-4 max-[1439px]:px-2 py-4">Settled On</th>
                      <th className="px-4 max-[1439px]:px-2 py-4 text-right">Amount</th>
                      <th className="px-4 max-[1439px]:px-2 py-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5">
                    {filteredHistory.map((order) => (
                      <tr key={order.id} className="hover:bg-[#F8FAFD] transition-colors">
                        <td className="px-4 max-[1439px]:px-2 py-4 font-medium text-black">
                          {order.invoice_number || order.invoice_no || order.invoiceNo || order.order_id || `#INV-${String(order.id).slice(0, 8).toUpperCase()}`}
                        </td>
                        <td className="px-4 max-[1439px]:px-2 py-4">
                          <div className="min-w-28 whitespace-normal break-words font-bold text-black text-xs">{saleCustomerName(order.customer_name)}</div>
                          <div className="font-mono text-[10px] text-black/70 font-bold">{order.customer_phone || "—"}</div>
                        </td>
                        <td className="px-4 max-[1439px]:px-2 py-4 font-black text-black">
                          {formatDate(order.bill_date || order.created_at)}
                        </td>
                        <td className="px-4 max-[1439px]:px-2 py-4">
                          <span className="px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Paid on {formatDate(order.credit_paid_at || order.bill_date)}
                          </span>
                        </td>
                        <td className="px-4 max-[1439px]:px-2 py-4 text-right font-black text-gray-900 text-sm">
                          {formatCurrency(calculateOrderTotals(order).total)}
                        </td>
                        <td className="px-4 max-[1439px]:px-2 py-4">
                          <div className="flex items-center justify-center gap-1.5">
                            {onViewInvoice && (
                              <button
                                type="button"
                                onClick={() => onViewInvoice(order.id)}
                                className="flex items-center justify-center w-8 h-8 bg-black/5 hover:bg-black/10 text-black rounded-lg transition-colors cursor-pointer"
                                title="View order details"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                            )}
                            {onPrintInvoice && (
                              <button
                                type="button"
                                onClick={() => onPrintInvoice(order.id)}
                                className="flex items-center justify-center w-8 h-8 bg-[#2F6FED]/15 hover:bg-[#2F6FED]/30 text-[#001F73] rounded-lg transition-colors cursor-pointer"
                                title="Print Receipt"
                              >
                                <Printer className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleWhatsAppShare(order)}
                              className="flex items-center justify-center w-8 h-8 bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981] rounded-lg transition-colors cursor-pointer"
                              title="Share WhatsApp Receipt"
                            >
                              <MessageCircle className="w-4 h-4" />
                            </button>
                            {onDeleteOrder && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm(`Delete order #${order.id}?`)) {
                                    onDeleteOrder(order.id);
                                  }
                                }}
                                className="flex items-center justify-center w-8 h-8 bg-[#FEE2E2] hover:bg-[#FECACA] text-[#DC2626] rounded-lg transition-colors cursor-pointer"
                                title="Delete Order"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
