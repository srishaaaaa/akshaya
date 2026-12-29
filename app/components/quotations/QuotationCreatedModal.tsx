"use client";

import React from "react";
import { MessageCircle, Plus, Printer, X } from "lucide-react";
import { saleCustomerName } from "@/lib/customerName";
import { saleTypeLabel } from "@/lib/gst";
import { fmtQuoteDate, quotationTotals, quoteQty, quoteRateFor, type Quotation } from "@/lib/quotations";

const money = (n: number) => `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const card = "bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-xs space-y-3";
const cardTitle = "text-[10px] font-extrabold text-gray-500 uppercase tracking-widest border-b border-gray-100 pb-2 flex justify-between items-center";
const action = "h-11 px-3 rounded-xl font-black text-[10px] uppercase tracking-wider whitespace-nowrap flex items-center justify-center gap-1.5 transition-colors cursor-pointer";

/**
 * Shown right after Create Quotation in Billing, in the same layout as "Bill Generated" after Complete Sale.
 * It only reads the quotation that was saved: no invoice, no payment and no stock movement happens here.
 */
export default function QuotationCreatedModal({
  quotation: q,
  onPrint,
  onWhatsApp,
  onNewSale,
  onClose,
}: {
  quotation: Quotation;
  onPrint: () => void;
  onWhatsApp: () => void;
  onNewSale: () => void;
  onClose: () => void;
}) {
  const t = quotationTotals(q);
  const hasGst = t.gstBreakdown.length > 0;
  const row = (label: string, value: React.ReactNode, cls = "text-black") => (
    <div key={label} className="flex justify-between items-start gap-4 text-xs">
      <span className="shrink-0 font-semibold text-gray-600">{label}</span>
      <span className={`min-w-0 break-words text-right font-bold ${cls}`}>{value}</span>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-[390] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label={`Quotation created ${q.quotation_no}`}
    >
      <div className="flex flex-col gap-4 w-full max-w-[640px] min-w-0 bg-white rounded-2xl shadow-2xl p-4 sm:p-5 max-h-[94dvh] overflow-y-auto animate-in zoom-in-95 duration-200">
        <div className="flex justify-between items-center gap-3 pb-2 border-b border-black/10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-[#000000] tracking-tight">Quotation Created</h1>
              <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${hasGst ? "bg-[#2F6FED]/10 text-shop" : "bg-black/5 text-[#111827]"}`}>
                {hasGst ? "GST" : "Non-GST"}
              </span>
            </div>
            <p className="text-sm font-black tracking-wider tabular-nums text-[#001F73] mt-0.5">#{q.quotation_no}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#002A9A] hover:border-[#002A9A] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className={card}>
          <div className={cardTitle}>
            <span>Quotation Details</span>
            <span className="text-[9px] font-black text-shop bg-black/5 px-2 py-0.5 rounded">{saleTypeLabel(q.sale_type)}</span>
          </div>
          <div className="space-y-1.5 pb-2 border-b border-dashed border-gray-200">
            {row("Customer", saleCustomerName(q.customer_name))}
            {row("Mobile", q.phone || "N/A")}
            {q.customer_gstin && row("GSTIN", q.customer_gstin)}
            {q.address && row("Address", q.address)}
            {row("Quotation Date", fmtQuoteDate(q.quotation_date))}
            {row("Valid Until", fmtQuoteDate(q.valid_until))}
            {q.notes && row("Notes", <span className="whitespace-pre-wrap">{q.notes}</span>)}
          </div>
          <div className="space-y-1.5 pb-2 border-b border-dashed border-gray-200">
            {row("Subtotal", money(t.subtotal))}
            {t.manualDiscount > 0 && row(`Manual Discount${q.discount_type === "PERCENT" ? ` (${q.discount_value}%)` : ""}`, `-${money(t.manualDiscount)}`, "text-shop")}
            {t.couponDiscount > 0 && row(`Coupon${q.coupon_code ? ` (${q.coupon_code})` : ""}`, `-${money(t.couponDiscount)}`, "text-shop")}
            {hasGst
              ? t.gstBreakdown.map((r) => (
                  <React.Fragment key={r.rate}>
                    {row(`Taxable value @ ${r.rate}%`, money(r.taxable))}
                    {row(`CGST @ ${r.rate / 2}%`, money(r.cgst))}
                    {row(`SGST @ ${r.rate / 2}%`, money(r.sgst))}
                  </React.Fragment>
                ))
              : row("GST", "No GST")}
            {t.deliveryFee > 0 && row("Delivery", money(t.deliveryFee))}
          </div>
          <div className="flex justify-between items-center text-xs">
            <span className="font-semibold text-gray-600">Quotation Total</span>
            <span className="text-xl font-black tabular-nums text-black">{money(t.grandTotal)}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <button type="button" onClick={onPrint} className={`${action} bg-white border border-gray-300 hover:bg-gray-50 text-black shadow-2xs`}>
            <Printer className="w-3.5 h-3.5 text-shop" /> Print Quotation
          </button>
          <button type="button" onClick={onWhatsApp} className={`${action} bg-[#10B981] hover:bg-[#059669] text-white shadow-sm`}>
            <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
          </button>
          <button type="button" onClick={onNewSale} className={`${action} max-sm:col-span-2 bg-[#002A9A] hover:bg-[#001F73] text-white shadow-sm`}>
            <Plus className="w-3.5 h-3.5" /> New Sale
          </button>
        </div>

        <div className={card}>
          <div className={cardTitle}>Items Quoted</div>
          <div className="space-y-2 sm:max-h-[220px] sm:overflow-y-auto pr-1">
            {q.items.map((l, i) => {
              const sold = { qty: l.quantity, unit: l.unit, sellType: l.sell_type, tierQtyBase: l.tier_qty_base };
              const per = quoteRateFor(sold);
              return (
                <div key={i} className="flex justify-between items-start gap-4 text-xs py-1 border-b border-gray-50 last:border-none">
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-black">{l.name}</p>
                    <p className="text-[10px] font-bold text-gray-500">
                      {quoteQty(sold)} · {money(l.rate)}
                      {per && ` per ${per}`}
                    </p>
                  </div>
                  <span className="shrink-0 font-bold tabular-nums text-black">
                    {money(t.taxLines[i]?.gross ?? (Number(l.rate) || 0) * (Number(l.quantity) || 0))}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
