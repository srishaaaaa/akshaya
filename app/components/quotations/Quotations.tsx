"use client";

import React, { useMemo, useState } from "react";
import { ArrowRightLeft, Eye, FileText, MessageCircle, Pencil, Printer, Search } from "lucide-react";
import { saleCustomerName } from "@/lib/customerName";
import { downloadCsv } from "@/lib/csv";
import { todayIST } from "@/lib/istDate";
import ExportButton, { SubtitleWithExport } from "@/app/components/ExportButton";
import PeriodFilterBar from "@/app/components/PeriodFilterBar";
import { isDateInPeriod, type PeriodKey } from "@/lib/period";
import UserRoleFilter from "@/app/components/UserRoleFilter";
import GstFilter, { matchesGstFilter, type GstFilterValue } from "@/app/components/GstFilter";
import CreatedByBadge from "@/app/components/CreatedByBadge";
import { matchesRoleFilter, type RoleFilter } from "@/lib/userRole";
import DocumentViewShell from "@/app/components/DocumentViewShell";
import PrintSettingsModal from "@/app/components/PrintSettingsModal";
import QuotationDocument from "./QuotationDocument";
import { fmtQuoteDate, QUOTATION_CSV_HEADER, quotationAsPrintOrder, quotationCsvRows, quotationDisplayStatus, quotationPrintDoc, type Quotation } from "@/lib/quotations";

const money = (n: number) => `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const STATUS_CLS: Record<string, string> = {
  Open: "bg-[#E6EEFD] text-[#001F73] border-[#2F6FED]/60",
  Expired: "bg-amber-50 text-amber-800 border-amber-300",
  Converted: "bg-[#DCFCE7] text-[#166534] border-[#16A34A]/40",
  Cancelled: "bg-black/5 text-black/70 border-black/15",
};

/** In the list the status words are black; only the pill behind them is tinted. */
const LIST_STATUS_CLS: Record<string, string> = {
  Open: "bg-black/5 text-black border-black/10",
  Expired: "bg-amber-50 text-black border-amber-300",
  Converted: "bg-[#DCFCE7] text-black border-[#16A34A]/40",
  Cancelled: "bg-black/5 text-black border-black/15",
};

const iconBtn = "flex h-8 w-8 shrink-0 max-md:h-9 max-md:w-9 items-center justify-center rounded-lg transition-colors cursor-pointer";

export type QuotationActions = {
  /** Eye icon: the details popup. */
  onView: (q: Quotation) => void;
  /** Document icon: the A4 quotation on screen. */
  onDocument: (q: Quotation) => void;
  onPrint: (q: Quotation) => void;
  onWhatsApp: (q: Quotation) => void;
  onEdit: (q: Quotation) => void;
  onConvert: (q: Quotation) => void;
  onViewInvoice: (invoiceNo: string) => void;
};

/** One quotation as its document (the sheet icon, and after saving an edit): the same window as an Order History invoice. */
export function QuotationViewModal({ quotation: q, onClose }: { quotation: Quotation; onClose: () => void }) {
  const [printing, setPrinting] = useState(false);
  return (
    <>
      <DocumentViewShell
        title="Quotation Preview"
        number={q.quotation_no}
        printLabel="Print Quotation"
        onPrint={() => setPrinting(true)}
        fullPageHref={`/quotation/${q.id}`}
        onClose={onClose}
      >
        <div className="flex w-full justify-center py-2">
          <QuotationDocument quotation={q} />
        </div>
      </DocumentViewShell>
      <PrintSettingsModal isOpen={printing} onClose={() => setPrinting(false)} order={quotationAsPrintOrder(q)} doc={quotationPrintDoc(q)} />
    </>
  );
}

/** Sidebar → Quotations: every saved quotation with View, Print, WhatsApp, Edit and Convert to Invoice. */
export default function Quotations({
  quotations,
  loading,
  error,
  ...a
}: {
  quotations: Quotation[];
  loading: boolean;
  error?: string;
} & QuotationActions) {
  const [search, setSearch] = useState("");
  const [searchName, setSearchName] = useState("");
  const [searchPhone, setSearchPhone] = useState("");
  const [status, setStatus] = useState<"ALL" | "Open" | "Expired" | "Converted">("ALL");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("ALL");
  const [gstFilter, setGstFilter] = useState<GstFilterValue>("ALL");
  const [period, setPeriod] = useState<PeriodKey>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    const n = searchName.trim().toLowerCase();
    const ph = searchPhone.replace(/\D/g, "");
    return quotations.filter((q) => {
      if (s && !q.quotation_no.toLowerCase().includes(s)) return false;
      if (n && !saleCustomerName(q.customer_name).toLowerCase().includes(n)) return false;
      if (ph && !q.phone.includes(ph)) return false;
      if (status !== "ALL" && quotationDisplayStatus(q) !== status) return false;
      if (!matchesRoleFilter(q.created_by, roleFilter)) return false;
      if (!matchesGstFilter(q, gstFilter)) return false;
      // The quotation date is a plain day: read it as local midnight, like the From / To dates.
      return isDateInPeriod(`${String(q.quotation_date).slice(0, 10)}T00:00:00`, period, fromDate, toDate);
    });
  }, [quotations, search, searchName, searchPhone, status, roleFilter, gstFilter, period, fromDate, toDate]);

  const counts = useMemo(() => {
    const c = { Open: 0, Expired: 0, Converted: 0 } as Record<string, number>;
    quotations.forEach((q) => (c[quotationDisplayStatus(q)] = (c[quotationDisplayStatus(q)] || 0) + 1));
    return c;
  }, [quotations]);

  // The parts of a row, the same in the table and on the phone cards. Text follows Order History: the main
  // figures in solid black, the lines under them smaller and softer.
  const cell = "px-3 max-[1439px]:px-1.5 py-4";
  /** Time it was made, when that was on the quotation's own date. */
  const createdTime = (q: Quotation) => {
    const at = q.created_at ? new Date(q.created_at) : null;
    if (!at || isNaN(at.getTime()) || todayIST(at) !== String(q.quotation_date).slice(0, 10)) return "";
    return at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
  };
  const validUntil = (q: Quotation) => (
    <span className={`font-bold ${quotationDisplayStatus(q) === "Expired" ? "text-amber-700" : "text-black"}`}>{fmtQuoteDate(q.valid_until)}</span>
  );
  const statusCell = (q: Quotation) => {
    const st = quotationDisplayStatus(q);
    return (
      <>
        <span className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${LIST_STATUS_CLS[st]}`}>{st}</span>
        {q.status === "CONVERTED" && q.converted_invoice_no && (
          <button type="button" onClick={() => a.onViewInvoice(q.converted_invoice_no!)} className="mt-1 block whitespace-nowrap tabular-nums text-[10px] font-semibold text-black/70 underline cursor-pointer max-md:ml-auto">
            {q.converted_invoice_no}
          </button>
        )}
      </>
    );
  };
  const rowActions = (q: Quotation) => {
    const open = q.status === "OPEN";
    return (
      <div className="flex items-center gap-1 max-md:justify-between md:justify-center">
        <button type="button" onClick={() => a.onView(q)} title="Quotation details" aria-label={`Details of ${q.quotation_no}`} className={`${iconBtn} bg-black/5 text-black hover:bg-black/10`}>
          <Eye className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => a.onDocument(q)} title="Open A4 quotation" aria-label={`Open A4 quotation ${q.quotation_no}`} className={`${iconBtn} bg-[#EDE7F6] text-[#1E3A8A] hover:bg-[#D1C4E9]`}>
          <FileText className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => a.onPrint(q)} title="Print quotation" aria-label={`Print ${q.quotation_no}`} className={`${iconBtn} bg-[#2F6FED]/15 text-[#001F73] hover:bg-[#2F6FED]/30`}>
          <Printer className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => a.onWhatsApp(q)} title="Send on WhatsApp" aria-label={`Send ${q.quotation_no} on WhatsApp`} className={`${iconBtn} bg-[#10B981]/10 text-[#10B981] hover:bg-[#10B981]/20`}>
          <MessageCircle className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => a.onEdit(q)} disabled={!open} title={open ? "Edit quotation" : "Converted quotations cannot be edited"} aria-label={`Edit ${q.quotation_no}`}
          className={`${iconBtn} bg-[#E6EEFD] text-[#001F73] hover:bg-[#DCE7FD] disabled:cursor-not-allowed disabled:opacity-40`}>
          <Pencil className="h-4 w-4" />
        </button>
        {open ? (
          <button type="button" onClick={() => a.onConvert(q)} className="ml-1 inline-flex h-8 max-md:h-9 items-center gap-1 whitespace-nowrap rounded-lg bg-[#002A9A] px-2.5 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#001F73] cursor-pointer">
            <ArrowRightLeft className="h-3.5 w-3.5" /> Convert<span className="max-[1439px]:hidden">to INV</span>
          </button>
        ) : (
          <span className="ml-1 inline-flex h-8 max-md:h-9 items-center whitespace-nowrap rounded-lg bg-black/5 px-3 text-[10px] font-black uppercase tracking-wider text-black/60">Converted</span>
        )}
      </div>
    );
  };

  const exportCsv = () => {
    if (list.length === 0) {
      alert("No quotations to export for the current filters.");
      return;
    }
    downloadCsv(`quotations-${todayIST()}.csv`, QUOTATION_CSV_HEADER, quotationCsvRows(list));
  };

  const input = "w-full bg-white border border-black/10 rounded-xl px-3 h-10 text-xs font-semibold focus:outline-none focus:border-[#2F6FED]";

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col pb-8 sm:pr-2">
      <div className="mb-6 flex flex-col items-start justify-between gap-4 xl:flex-row xl:items-center">
        <div className="max-sm:w-full">
            <h2 className="whitespace-nowrap text-[28px] font-black leading-tight tracking-tight text-black">Quotations</h2>
          <SubtitleWithExport exportButton={<ExportButton phone onClick={exportCsv} />}>Price offers to share and convert</SubtitleWithExport>
        </div>
        <PeriodFilterBar
          period={period}
          from={fromDate}
          to={toDate}
          onChange={(p, from, to) => {
            setPeriod(p);
            setFromDate(from);
            setToDate(to);
          }}
          onExport={exportCsv}
        />
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 rounded-2xl border border-black/10 bg-white p-4 shadow-sm sm:gap-4 sm:p-5 lg:grid-cols-6">
        <label className="col-span-2 block sm:col-span-1">
          <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Search QT No</span>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-black/65" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. QT-2026-HRYEJ" className={`${input} pl-9`} />
          </div>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Customer Name</span>
          <input value={searchName} onChange={(e) => setSearchName(e.target.value)} placeholder="Search name..." className={input} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Customer Phone</span>
          <input value={searchPhone} onChange={(e) => setSearchPhone(e.target.value)} placeholder="Search phone..." className={input} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={`${input} cursor-pointer font-bold`}>
            <option value="ALL">All ({quotations.length})</option>
            <option value="Open">Open ({counts.Open || 0})</option>
            <option value="Expired">Expired ({counts.Expired || 0})</option>
            <option value="Converted">Converted ({counts.Converted || 0})</option>
          </select>
        </label>
        <UserRoleFilter value={roleFilter} onChange={setRoleFilter} />
        <GstFilter value={gstFilter} onChange={setGstFilter} />
      </div>

      <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
        {error ? (
          <p className="p-8 text-center text-sm font-bold text-[#B91C1C]">{error}</p>
        ) : list.length === 0 ? (
          <div className="p-10 text-center">
            <FileText className="mx-auto mb-3 h-8 w-8 text-[#002A9A]" />
            <p className="text-sm font-black text-black">{loading ? "Loading quotations…" : quotations.length ? "No quotations match your filters." : "No quotations yet."}</p>
            {!loading && !quotations.length && (
              <p className="mt-1 text-xs font-semibold text-black/70">Create one from Billing → Financial Option → Quotation.</p>
            )}
          </div>
        ) : (
          <>
          {/* Phones: one card per quotation */}
          <div className="divide-y divide-black/10 xl:hidden">
            {list.map((q) => (
              <div key={q.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-col items-start gap-1"><p className="text-xs font-semibold tabular-nums text-black">{q.quotation_no}</p><CreatedByBadge role={q.created_by} /></div>
                    <p className="mt-0.5 text-sm font-bold text-black">{saleCustomerName(q.customer_name)}</p>
                    <p className="font-mono text-xs font-bold text-black">{q.phone || "-"}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-base font-black text-black">{money(q.grand_total)}</p>
                    <div className="mt-1">{statusCell(q)}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-end justify-between gap-2 text-xs">
                  <p>
                    <span className="block text-[10px] font-semibold text-black/70">Quotation date</span>
                    <span className="font-bold text-black">{fmtQuoteDate(q.quotation_date)}</span>
                  </p>
                  <p>
                    <span className="block text-[10px] font-semibold text-black/70">Valid until</span>
                    {validUntil(q)}
                  </p>
                </div>
                {rowActions(q)}
              </div>
            ))}
          </div>
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[860px] border-collapse text-left">
              <thead className="select-none border-b border-black/10 text-[11px] font-black uppercase tracking-wider text-black">
                <tr>
                  {["QT No", "Customer", "Quotation Date", "Valid Until", "Amount", "Status", "Actions"].map((h) => (
                    <th key={h} className={`px-3 max-[1439px]:px-1.5 py-4 first:pl-4 last:pr-4 ${h === "Amount" ? "text-right" : h === "Actions" ? "text-center" : ""}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((q) => (
                  <tr key={q.id} className="border-b border-black/5 transition-colors hover:bg-[#F8FAFD]">
                    <td className={`${cell} pl-4 whitespace-nowrap text-xs font-semibold tabular-nums text-black`}><div className="flex flex-col items-start gap-1"><span>{q.quotation_no}</span><CreatedByBadge role={q.created_by} /></div></td>
                    <td className={`${cell} text-xs font-bold text-black`}>
                      {saleCustomerName(q.customer_name)}
                      <span className="block font-mono text-[10px] font-semibold text-black/70">{q.phone || "-"}</span>
                    </td>
                    <td className={`${cell} whitespace-nowrap text-xs font-bold text-black`}>
                      {fmtQuoteDate(q.quotation_date)}
                      {createdTime(q) && <span className="block text-[10px] font-semibold text-black/70">{createdTime(q)}</span>}
                    </td>
                    <td className={`${cell} whitespace-nowrap text-xs`}>{validUntil(q)}</td>
                    <td className={`${cell} text-right text-sm font-black text-black`}>{money(q.grand_total)}</td>
                    <td className={cell}>{statusCell(q)}</td>
                    <td className={`${cell} pr-4`}>{rowActions(q)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </div>
  );
}
