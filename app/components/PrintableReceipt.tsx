"use client";

import { formatLineQty, formatPrintQty, lineRateSuffix } from "@/lib/inventory";
import { quoteQty, quoteRateFor } from "@/lib/quotations";
import React from "react";
import { BRAND_EN, BRAND_LOGO, BRAND_ADDRESS, BRAND_PHONE_DISPLAY, BRAND_EMAIL, BRAND_GSTIN, BRAND_SUBTITLE, BRAND_SECONDARY_PHONE_DISPLAY, DEFAULT_INVOICE_TERMS } from "@/lib/brand";
import { formatINR } from "@/lib/money";
import { getOrderTotals, numberToWords } from "@/lib/orderTotals";
import { buildPaymentRows, paymentModeLabel, upiViaOf } from "@/lib/paymentRows";
import { invoiceTitleFor } from "@/lib/orderStatus";
import { saleCustomerName } from "@/lib/customerName";

/** Invoice logo: the print logo (public/logo-print.png), else the shop logo, else the shop name.
 *  Thermal receipts never print a logo. */
const PRINT_LOGO = "/logo-print.png"; // small JPEG (~23 KB) keeps saved PDF invoices in KB

function PrintLogo({ className, fallback }: { className: string; fallback: React.ReactNode }) {
  const sources = [PRINT_LOGO, BRAND_LOGO].filter((s, i, a) => s && a.indexOf(s) === i);
  const [idx, setIdx] = React.useState(0);
  const ref = React.useRef<HTMLImageElement>(null);
  // An image that failed before hydration never fires onError, so check it once mounted.
  React.useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth === 0) setIdx((i) => i + 1);
  }, [idx]);
  if (idx >= sources.length) return <>{fallback}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={ref} key={sources[idx]} src={sources[idx]} alt={BRAND_EN} className={className} onError={() => setIdx((i) => i + 1)} />
  );
}

export interface PrintableReceiptItem {
  id?: string;
  snapshot_name?: string;
  name?: string;
  item_name?: string;
  snapshot_price?: number | string;
  price?: number | string;
  rate?: number | string;
  quantity: number;
  /** Loose lines: quantity is in this unit (0.1 kg) and the rate is per this unit. */
  unit?: string | null;
  sell_type?: string | null;
  tier_qty_base?: number | null;
  /** Photo of the billed variant (A4 / PDF invoice only; thermal slips stay text-only). */
  image_url?: string | null;
  /** Item-level GST (bills from 2026-12-20): this line's rate, Inclusive / Exclusive and HSN. */
  gst_rate?: number | null;
  tax_mode?: string | null;
  hsn_code?: string | null;
  price_type?: string | null;
  description?: string | null;
  desc?: string | null;
}

/** Small item photo on the A4 invoice. A photo that fails to load is simply left out. */
function ItemPhoto({ url }: { url?: string | null }) {
  const [failed, setFailed] = React.useState(false);
  if (!url || failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" onError={() => setFailed(true)} className="h-9 w-9 shrink-0 rounded border border-zinc-200 object-cover" />
  );
}

export interface PrintableReceiptProps {
  order: {
    id: string;
    customer_name?: string | null;
    customer_phone?: string | null;
    customer_address?: string | null;
    created_at?: string;
    bill_date?: string;
    payment_mode?: string;
    payment_method?: string;
    subtotal?: number;
    discount_amount?: number;
    manual_discount_amount?: number;
    discount_value?: number;
    discount_type?: string;
    coupon_discount_amount?: number;
    is_gst?: boolean;
    gst_rate?: number;
    gst_percentage?: number;
    gst_amount?: number;
    delivery_fee?: number;
    delivery_charge?: number;
    total_amount?: number;
    grand_total?: number;
    cash_received?: number;
    amount_received?: number;
    amount_paid?: number;
    change_returned?: number;
    balance_due?: number;
    status?: string;
    is_credit?: boolean;
    credit_status?: string | null;
    is_advance?: boolean;
    invoice_no?: string;
    invoice_number?: string;
    invoiceNo?: string;
    items?: PrintableReceiptItem[];
    sale_type?: string | null;
    customer_gstin?: string | null;
  };
  paper?: string;
  size?: string;
  /** Another document printed in this same design (e.g. "QUOTATION"): replaces the invoice title. */
  docTitle?: string;
  /** Extra lines under the number and date (e.g. Valid until). */
  docMeta?: { label: string; value: string }[];
  /** A quotation has no payment: leave out the payment lines and mode. */
  hidePayment?: boolean;
  /** Line under "Terms & Notes" (e.g. quotation notes). */
  notes?: string | null;
  /** On screen with the page margins of the printed A4 sheet (quotations). */
  sheet?: boolean;
}

/** "HSN 0910 · GST 5% incl." for a line that carries its own GST. */
function lineTaxNote(item: PrintableReceiptItem): string {
  const parts: string[] = [];
  if (item.hsn_code) parts.push(`HSN ${item.hsn_code}`);
  if (item.gst_rate !== undefined && item.gst_rate !== null && String(item.gst_rate) !== "") {
    const r = Number(item.gst_rate) || 0;
    parts.push(r > 0 ? `GST ${r}% ${String(item.tax_mode).toLowerCase() === "exclusive" ? "excl." : "incl."}` : "No GST");
  }
  return parts.join(" · ");
}

const QUOTATION_TERMS = [
  "This is a quotation, not a tax invoice. Prices and stock are confirmed when the invoice is made.",
  "GST is shown per item as quoted.",
];

export default function PrintableReceipt({ order, paper, size, docTitle, docMeta, hidePayment = false, notes, sheet = false }: PrintableReceiptProps) {
  // Thermal: measure the slip so the printed page is exactly one strip of roll, not an A4 sheet.
  const thermalRef = React.useRef<HTMLDivElement>(null);
  const [rollMm, setRollMm] = React.useState(0);
  React.useEffect(() => {
    const el = thermalRef.current;
    if (!el) return;
    const measure = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) setRollMm(Math.ceil((h * 25.4) / 96) + 8);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [paper, size]);

  const totals = getOrderTotals(order);
  const isGst = totals.gstAmount > 0;

  const isCredit =
    order.payment_method === "CREDIT" ||
    order.payment_method === "credit" ||
    String(order.payment_mode || "").toUpperCase() === "CREDIT" ||
    Boolean(order.is_credit);

  const isAdvance =
    Boolean(order.is_advance) ||
    String(order.id || "").startsWith("DEP-") ||
    String(order.invoice_no || order.invoice_number || order.invoiceNo || "").startsWith("DEP-");

  // Every sale document is a TAX INVOICE (cash, UPI, split, credit, and a settled advance order's
  // final bill). Only an advance deposit that is not settled yet is an ADVANCE RECEIPT.
  // Whether a credit bill is still unpaid shows in the payment lines (Balance Due), not the title.
  const isSettled =
    String(order.status || "").toUpperCase() === "COMPLETED" ||
    order.credit_status === "paid" ||
    totals.balance === 0;
  const isUnsettledCredit = isCredit && !isSettled;
  const title = docTitle || invoiceTitleFor({ isAdvance, isSettled });
  // A quotation is an offer, not a bill: no "Bill No", no time of sale, offer terms instead of receipt terms.
  const isQuote = String(order.status || "").toUpperCase() === "QUOTATION";
  const saleType = ""; // single panel: no Retail / Wholesale on the bill
  const customerName = saleCustomerName(order.customer_name);
  const customerGstin = String(order.customer_gstin || "").trim();

  const formattedDate = order.created_at
    ? new Date(order.created_at).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : order.bill_date ||
      new Date().toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });

  const displayInvoiceId = order.invoice_no || order.invoice_number || order.invoiceNo || order.id || "";

  const formattedTime = new Date(order.created_at || new Date()).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const combinedMode = paymentModeLabel(order);
  const paymentLabel = isCredit
    ? isSettled
      ? `CREDIT SETTLED · ${combinedMode.replace("CREDIT · PAID BY ", "")}`
      : "CREDIT SALE"
    : isAdvance
      ? isSettled
        ? `ADVANCE SETTLED · ${combinedMode}`
        : `ADVANCE RECEIVED · ${combinedMode}`
      : Number((order as any).advance_paid_earlier) > 0
        ? `PAID BY ${combinedMode}`
      : ["UPI", "GPAY"].includes(String(order.payment_method || "").toUpperCase()) || ["UPI", "GPAY"].includes(String(order.payment_mode || "").toUpperCase())
        ? "PAID BY UPI / GPAY"
        : order.payment_method === "CARD" || order.payment_mode === "CARD"
          ? "PAID BY CARD"
          : order.payment_method === "SPLIT" || order.payment_mode === "SPLIT"
            ? "SPLIT PAYMENT"
            : "PAID BY CASH";

  const receiptItems: PrintableReceiptItem[] =
    Array.isArray(order.items) && order.items.length > 0
      ? (order.items as PrintableReceiptItem[])
      : Array.isArray((order as any).order_items) && (order as any).order_items.length > 0
      ? ((order as any).order_items as PrintableReceiptItem[])
      : [];


  const soldAs = (item: PrintableReceiptItem, qty: number) => ({ qty, unit: item.unit, sellType: item.sell_type, tierQtyBase: item.tier_qty_base });
  const payRows = hidePayment ? [] : buildPaymentRows(order);
  const phones = [BRAND_SECONDARY_PHONE_DISPLAY, BRAND_PHONE_DISPLAY].filter((v, i, a) => v && a.indexOf(v) === i).join(", ");

  if (paper === "thermal") {
    const roll = size === "58" ? 58 : 80;
    const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const num = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    // Item rows of a quotation: whole rupees print without ".00" (1,000), paise stay (12.50).
    const itemNum = (n: number) => (isQuote && Number.isInteger(Math.round(n * 100) / 100) ? Math.round(n).toLocaleString("en-IN") : num(n));
    const line = <div className="my-1 border-t border-dashed border-black" />;
    const dbl = <div className="my-1 border-t-[3px] border-double border-black" />;
    const lines = receiptItems.map((item) => {
      const unitPrice = Number(item.snapshot_price ?? (item as any).price ?? (item as any).rate ?? 0);
      const qty = Number(item.quantity ?? (item as any).qty ?? 1);
      const name = item.snapshot_name || (item as any).name || (item as any).product_name || "Item";
      const loose = String(item.sell_type || "").toUpperCase() === "LOOSE";
      return {
        name,
        qty,
        unitPrice,
        loose,
        qtyLabel: isQuote ? quoteQty(soldAs(item, qty)) : formatPrintQty(qty, item.unit, item.sell_type, item.tier_qty_base),
        rateSuffix: isQuote ? quoteRateFor(soldAs(item, qty)).replace(/^(?=.)/, "/") : lineRateSuffix(item.unit, item.sell_type, item.tier_qty_base),
        total: Math.round(unitPrice * qty * 100) / 100,
        taxNote: lineTaxNote(item),
      };
    });
    // Each number column is as wide as its longest figure, so "1.5 kg" and "1,000.00" never run into each
    // other. When little is left for the item name (narrow 58 mm roll, big amounts) it gets its own row.
    const longest = (texts: string[], min: number) => Math.max(min, ...texts.map((t) => t.length)) + 1;
    const qtyW = longest(lines.map((l) => l.qtyLabel), 3);
    const rateW = longest(lines.map((l) => itemNum(l.unitPrice)), 4);
    const amtW = longest(lines.map((l) => itemNum(l.total)), 6);
    const nameOnTop = (roll === 58 ? 34 : 40) - qtyW - rateW - amtW < 11;
    // Loose lines count as one item each; weights are never added to piece counts.
    const itemCount = lines.reduce((n, l) => n + (l.loose ? 1 : l.qty), 0);
    const when = new Date(order.created_at || new Date());
    const date = `${String(when.getDate()).padStart(2, "0")}-${String(when.getMonth() + 1).padStart(2, "0")}-${when.getFullYear()}`;
    const time = when.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
    const row = (label: React.ReactNode, value: React.ReactNode, cls = "") => (
      <div className={`flex justify-between gap-2 ${cls}`}>
        <span className="min-w-0 break-words whitespace-pre-wrap">{label}</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums">{value}</span>
      </div>
    );

    return (
      <div
        ref={thermalRef}
        className={`invoice-sheet thermal-roll bg-white mx-auto text-black font-mono font-medium leading-snug shadow-md print:shadow-none ${
          roll === 58 ? "w-[58mm] px-[2mm] text-[10px]" : "w-[80mm] px-[3mm] text-[11.5px]"
        } py-[3mm]`}
      >
        <style>{`
          @media print {
            @page { size: ${roll}mm ${rollMm || 297}mm; margin: 0; }
            html, body {
              width: ${roll}mm !important;
              background: #ffffff !important;
              color: #000000 !important;
              padding: 0 !important;
              margin: 0 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .no-print, .print-hidden, .print\:hidden { display: none !important; }
            .invoice-sheet.thermal-roll {
              border: none !important;
              box-shadow: none !important;
              width: ${roll}mm !important;
              max-width: ${roll}mm !important;
              margin: 0 !important;
              padding: 3mm ${roll === 58 ? 2 : 3}mm !important;
            }
          }
        `}</style>

        {/* Shop header */}
        <div className="text-center">
          <h1 className="text-[1.5em] font-black uppercase tracking-tight">{BRAND_EN}</h1>
          {BRAND_ADDRESS && <p className="text-[0.92em] leading-tight">{BRAND_ADDRESS}</p>}
          {phones && <p className="text-[0.92em] leading-tight">Ph: {phones}</p>}
          {BRAND_EMAIL && <p className="text-[0.92em] leading-tight break-all">{BRAND_EMAIL}</p>}
          {BRAND_GSTIN && <p className="text-[0.92em] font-bold">GSTIN: {BRAND_GSTIN}</p>}
        </div>

        {line}
        <p className="text-center font-black tracking-[0.2em] text-[1.1em]">{title}</p>
        {line}

        {/* Bill details */}
        {row(`${isQuote ? "Quotation No" : "Bill No"}: ${displayInvoiceId}`, "")}
        {row(`Date: ${date}`, isQuote ? "" : time)}
        {(docMeta || []).map((m) => (
          <div key={m.label}>{row(`${m.label}: ${m.value}`, "")}</div>
        ))}
        {saleType && row(`Type: ${saleType}`, "")}
        <p className="break-words">
          Name: {customerName || "Walk-in"}
          {order.customer_phone ? ` · ${order.customer_phone}` : ""}
        </p>
        {customerGstin && <p className="break-words">Cust. GSTIN: {customerGstin}</p>}

        {line}
        {/* Item table */}
        <table className="w-full table-fixed border-collapse">
          <colgroup>
            <col />
            <col style={{ width: `${qtyW}ch` }} />
            <col style={{ width: `${rateW}ch` }} />
            <col style={{ width: `${amtW}ch` }} />
          </colgroup>
          <thead>
            <tr className="font-black">
              <th className="text-left font-black">Item</th>
              <th className="text-right font-black">Qty</th>
              <th className="text-right font-black">Rate</th>
              <th className="text-right font-black">Amount</th>
            </tr>
            <tr><td colSpan={4}>{line}</td></tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <React.Fragment key={i}>
                {nameOnTop && (
                  <tr>
                    <td colSpan={4} className="break-words pt-0.5">{l.name}</td>
                  </tr>
                )}
                <tr className="align-top">
                  <td className={`break-words pr-1 ${nameOnTop ? "pb-0.5" : "py-0.5"}`}>
                    {nameOnTop ? null : l.name}
                    {l.taxNote ? <span className="block text-[0.85em]">{l.taxNote}</span> : null}
                  </td>
                  <td className={`whitespace-nowrap text-right tabular-nums ${nameOnTop ? "pb-0.5" : "py-0.5"}`}>{l.qtyLabel}</td>
                  <td className={`whitespace-nowrap text-right tabular-nums ${nameOnTop ? "pb-0.5" : "py-0.5"}`}>
                    {itemNum(l.unitPrice)}
                    {l.rateSuffix ? <span className="block text-[0.85em]">{l.rateSuffix}</span> : null}
                  </td>
                  <td className={`whitespace-nowrap text-right tabular-nums ${nameOnTop ? "pb-0.5" : "py-0.5"}`}>{itemNum(l.total)}</td>
                </tr>
              </React.Fragment>
            ))}
          </tbody>
        </table>
        {line}
        {row(`Items: ${lines.length}   Qty: ${itemCount}`, money(totals.subtotal))}
        {totals.manualDiscount > 0 && row(`Discount${totals.discountType === "PERCENT" && totals.discountValue > 0 ? ` (${totals.discountValue}%)` : ""}`, `-${money(totals.manualDiscount)}`)}
        {totals.couponDiscount > 0 && row(`Coupon${(order as any).coupon_code ? ` ${(order as any).coupon_code}` : ""}`, `-${money(totals.couponDiscount)}`)}
        {totals.discount > 0 && totals.manualDiscount === 0 && totals.couponDiscount === 0 && row("Discount", `-${money(totals.discount)}`)}
        {totals.gstAmount > 0 && totals.lineTax && totals.gstBreakdown.length > 0 ? (
          <>
            {row(totals.lineTaxMode === "exclusive" ? "GST (added)" : totals.lineTaxMode === "mixed" ? "GST (per item)" : "GST (incl. in total)", money(totals.gstAmount))}
            {totals.gstBreakdown.map((r) => (
              <div key={r.rate}>
                {row(`  Taxable @ ${r.rate}%`, money(r.taxable))}
                {row(`  CGST @ ${r.rate / 2}%`, money(r.cgst))}
                {row(`  SGST @ ${r.rate / 2}%`, money(r.sgst))}
              </div>
            ))}
          </>
        ) : totals.gstAmount > 0 ? (
          <>
            {row(`CGST @ ${totals.gstPercent / 2}%`, money(totals.cgst))}
            {row(`SGST @ ${totals.gstPercent / 2}%`, money(totals.sgst))}
          </>
        ) : null}
        {totals.deliveryFee > 0 && row("Delivery", money(totals.deliveryFee))}

        {dbl}
        {row(totals.gstAmount > 0 ? (totals.lineTax && totals.lineTaxMode === "mixed" ? "TOTAL" : totals.taxMode === "exclusive" ? "TOTAL (GST added)" : "TOTAL (incl. GST)") : "TOTAL", money(totals.grandTotal), "text-[1.35em] font-black")}
        {dbl}

        {/* Payment */}
        <div className="space-y-0.5">
          {payRows.map((r, i) => (
            <div key={i}>{row(r.label, r.value, r.strong ? "font-black" : "")}</div>
          ))}
          {upiViaOf(order) && <p>via {upiViaOf(order)}</p>}
        </div>

        {line}
        {notes ? <p className="break-words whitespace-pre-wrap">Note: {notes}</p> : null}
        <div className="text-center">
          <p className="font-bold">thank you — come again</p>
        </div>
        <p className="text-center mt-1">* * *</p>
      </div>
    );
  }

  // ---- A4 / A5: laid out like the Akshaya Products bill book, with item-level GST ----
  const INK = "#002A9A";
  const rsP = (n: number) => {
    const fixed = (Math.round(n * 100) / 100).toFixed(2);
    const [rs, p] = fixed.split(".");
    return { rs: Number(rs).toLocaleString("en-IN"), p };
  };
  const bookDate = (() => {
    const d = new Date(order.created_at || order.bill_date || new Date());
    return isNaN(d.getTime())
      ? formattedDate
      : `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
  })();
  const partyGst = customerGstin || String((order as any).party_gst_no || "").trim();
  const extraRows: { label: string; value: number; minus?: boolean }[] = [];
  const hasAdjustments =
    totals.manualDiscount > 0 || totals.couponDiscount > 0 || totals.discount > 0 || totals.gstAmount > 0 || totals.deliveryFee > 0;
  if (hasAdjustments) {
    extraRows.push({ label: "Sub Total", value: totals.subtotal });
    if (totals.manualDiscount > 0)
      extraRows.push({ label: `Discount${totals.discountType === "PERCENT" && totals.discountValue > 0 ? ` (${totals.discountValue}%)` : ""}`, value: totals.manualDiscount, minus: true });
    if (totals.couponDiscount > 0)
      extraRows.push({ label: `Coupon${(order as any).coupon_code ? ` ${(order as any).coupon_code}` : ""}`, value: totals.couponDiscount, minus: true });
    if (totals.discount > 0 && totals.manualDiscount === 0 && totals.couponDiscount === 0)
      extraRows.push({ label: "Discount", value: totals.discount, minus: true });
    if (totals.gstAmount > 0 && totals.lineTax && totals.gstBreakdown.length > 0) {
      // Item-level GST: taxable value and CGST / SGST for every rate on the bill.
      for (const r of totals.gstBreakdown) {
        extraRows.push({ label: `Taxable value @ ${r.rate}%`, value: r.taxable });
        extraRows.push({ label: `CGST @ ${r.rate / 2}%`, value: r.cgst });
        extraRows.push({ label: `SGST @ ${r.rate / 2}%`, value: r.sgst });
      }
    } else if (totals.gstAmount > 0) {
      extraRows.push({ label: `CGST @ ${totals.gstPercent / 2}%`, value: totals.cgst });
      extraRows.push({ label: `SGST @ ${totals.gstPercent / 2}%`, value: totals.sgst });
    }
    if (totals.deliveryFee > 0) extraRows.push({ label: "Delivery", value: totals.deliveryFee });
  }
  const gstNote =
    totals.gstAmount > 0
      ? totals.lineTax && totals.lineTaxMode === "mixed"
        ? "GST per item"
        : totals.taxMode === "exclusive"
          ? "GST added"
          : "Incl. GST"
      : "";
  const minRows = size === "a5" ? 6 : 10;
  const blankRows = Math.max(0, minRows - receiptItems.length);
  const cell = "border-r px-2 align-top";
  const line = { borderColor: INK };

  return (
    <div
      className={`invoice-sheet w-full max-w-[210mm] mx-auto bg-white font-sans text-black border border-zinc-200 print:border-none print:p-0 print:m-0 print:max-w-none ${sheet ? "p-3 sm:px-[15mm] sm:py-[14mm]" : "p-3.5 sm:p-6 md:p-8 rounded-lg"}`}
    >
      <style>{`
        @media print {
          @page {
            size: ${size === "a5" ? "A5 portrait" : "A4 portrait"};
            margin: 6mm;
          }
          html, body {
            background: #ffffff !important;
            color: #000000 !important;
            margin: 0 !important;
            padding: 0 !important;
            width: auto !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .no-print, .print-hidden, .print\\:hidden {
            display: none !important;
          }
          .invoice-sheet, .invoice-sheet * {
            box-sizing: border-box !important;
          }
          .invoice-sheet {
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 8mm 9mm !important;
            overflow: visible !important;
          }
        }
      `}</style>

      {/* GSTIN / phone strip */}
      <div className="flex flex-col sm:flex-row sm:justify-between gap-1 text-xs font-semibold" style={{ color: INK }}>
        <span>GSTIN : {BRAND_GSTIN}</span>
        <div className="sm:text-right">
          {phones && <div>Phone: {phones}</div>}
          {BRAND_EMAIL && <div className="font-medium">E-Mail: {BRAND_EMAIL}</div>}
        </div>
      </div>

      {/* Logo, name, tagline, address */}
      <div className="mt-2 text-center">
        <PrintLogo
          className="mx-auto block h-16 sm:h-20 w-auto max-w-[320px] object-contain"
          fallback={
            <h1 className="text-2xl font-black tracking-tight uppercase" style={{ color: INK }}>
              {BRAND_EN}
            </h1>
          }
        />
        {BRAND_SUBTITLE && (
          <p className="mt-1 text-base sm:text-lg font-bold" style={{ color: INK }}>
            {BRAND_SUBTITLE}
          </p>
        )}
        {BRAND_ADDRESS && (
          <p className="mt-1 text-xs sm:text-sm font-medium max-w-md mx-auto leading-snug" style={{ color: INK }}>
            {BRAND_ADDRESS}
          </p>
        )}
        <span
          className={`mt-2 inline-block px-3 py-0.5 text-xs font-black rounded uppercase tracking-[0.2em] border ${
            isUnsettledCredit ? "bg-amber-50 text-amber-900 border-amber-400" : "bg-white"
          }`}
          style={isUnsettledCredit ? undefined : { color: INK, borderColor: INK }}
        >
          {title}
        </span>
      </div>

      {/* No. / Date */}
      <div className="mt-3 flex justify-between items-end gap-4 text-sm sm:text-base" style={{ color: INK }}>
        <div>
          No. <span className="font-mono font-bold text-black text-[1.05em]">{displayInvoiceId}</span>
          {saleType && <span className="ml-2 text-[11px] font-bold uppercase text-black/70">{saleType}</span>}
        </div>
        <div className="text-right">
          Date: <span className="font-bold text-black text-[1.05em]">{bookDate}</span>
          {!isQuote && <div className="text-[11px] text-zinc-600">{formattedTime}</div>}
          {(docMeta || []).map((m) => (
            <div key={m.label} className="text-xs font-semibold text-black">{m.label}: {m.value}</div>
          ))}
        </div>
      </div>

      {/* M/s. box */}
      <div className="mt-2 rounded-xl border-2 px-3 py-2 text-sm sm:text-base space-y-1.5" style={line}>
        <div className="flex gap-2 border-b border-dotted pb-1" style={line}>
          <span style={{ color: INK }}>M/s.</span>
          <span className="font-bold text-black">{customerName || "Cash Customer"}</span>
        </div>
        <div className="border-b border-dotted pb-1 min-h-[1.5em] text-sm font-medium text-black" style={line}>
          {order.customer_phone ? `Ph: +91 ${order.customer_phone}` : ""}
        </div>
        <div className="border-b border-dotted pb-1 min-h-[1.5em] text-sm font-medium text-black break-words" style={line}>
          {order.customer_address || ""}
        </div>
        <div className="flex gap-2 border-b border-dotted pb-1 text-sm" style={line}>
          <span style={{ color: INK }}>Party GST No.</span>
          <span className="font-mono font-bold text-black">{partyGst}</span>
        </div>
      </div>

      {/* Items table */}
      <div className="mt-3 rounded-xl border-2 overflow-hidden" style={line}>
        <table className="w-full table-fixed border-collapse text-sm sm:text-[15px]">
          <colgroup>
            <col />
            <col className="w-[17%]" />
            <col className="w-[17%]" />
            <col className="w-[15%]" />
            <col className="w-[7%]" />
          </colgroup>
          <thead>
            <tr className="font-semibold text-center leading-tight text-xs sm:text-sm" style={{ color: INK }}>
              <th rowSpan={2} className="border-r border-b-2 px-2 py-1.5 font-semibold" style={line}>Particulars</th>
              <th rowSpan={2} className="border-r border-b-2 px-1 py-1.5 font-semibold" style={line}>{isQuote ? "Qty" : <>Weight<br />Kg. Gr.</>}</th>
              <th rowSpan={2} className="border-r border-b-2 px-1 py-1.5 font-semibold" style={line}>Rate Per<br />Kg.</th>
              <th colSpan={2} className="border-b px-1 pt-1.5 font-semibold" style={line}>Amount</th>
            </tr>
            <tr className="text-center text-xs" style={{ color: INK }}>
              <th className="border-r border-b-2 px-1 pb-1 font-semibold" style={line}>Rs.</th>
              <th className="border-b-2 px-1 pb-1 font-semibold" style={line}>P.</th>
            </tr>
          </thead>
          <tbody>
            {receiptItems.map((item, index) => {
              const unitPrice = Number(item.snapshot_price ?? (item as any).price ?? (item as any).rate ?? 0);
              const qty = Number(item.quantity ?? (item as any).qty ?? 1);
              const name = item.snapshot_name || (item as any).name || (item as any).product_name || "Item";
              const amt = rsP(unitPrice * qty);
              const qtyLabel = isQuote ? quoteQty(soldAs(item, qty)) : formatLineQty(qty, item.unit, item.sell_type, item.tier_qty_base);
              const rateSuffix = isQuote ? quoteRateFor(soldAs(item, qty)).replace(/^(?=.)/, "/ ") : lineRateSuffix(item.unit, item.sell_type, item.tier_qty_base);
              const desc = item.description || item.desc;
              const tax = lineTaxNote(item);
              return (
                <tr key={index}>
                  <td className={`${cell} py-1.5 break-words font-semibold text-black`} style={line}>
                    {name}
                    {desc && !String(name).includes(String(desc)) ? <span className="block text-xs font-medium text-zinc-700">{desc}</span> : null}
                    {tax ? <span className="block text-xs font-medium text-zinc-700">{tax}</span> : null}
                  </td>
                  <td className={`${cell} py-1.5 text-center tabular-nums font-semibold text-black`} style={line}>{qtyLabel}</td>
                  <td className={`${cell} py-1.5 text-right tabular-nums font-semibold text-black`} style={line}>
                    {formatINR(unitPrice)}
                    {rateSuffix && <span className="block text-[11px] font-medium text-zinc-600">{rateSuffix}</span>}
                  </td>
                  <td className={`${cell} py-1.5 text-right tabular-nums font-bold text-black`} style={line}>{amt.rs}</td>
                  <td className="px-1 py-1.5 text-center tabular-nums font-semibold text-black align-top">{amt.p}</td>
                </tr>
              );
            })}
            {Array.from({ length: blankRows }).map((_, i) => (
              <tr key={`blank-${i}`} className="h-6">
                <td className={cell} style={line} />
                <td className={cell} style={line} />
                <td className={cell} style={line} />
                <td className={cell} style={line} />
                <td />
              </tr>
            ))}
            {extraRows.map((r, i) => {
              const v = rsP(r.value);
              return (
                <tr key={`x-${i}`} className={i === 0 ? "border-t-2" : ""} style={line}>
                  <td colSpan={3} className="border-r px-2 py-1 text-right text-sm font-medium" style={{ ...line, color: INK }}>{r.label}</td>
                  <td className={`${cell} py-1 text-right tabular-nums font-semibold text-black`} style={line}>{r.minus ? `-${v.rs}` : v.rs}</td>
                  <td className="px-1 py-1 text-center tabular-nums font-semibold text-black">{v.p}</td>
                </tr>
              );
            })}
            <tr className="border-t-2" style={line}>
              <td colSpan={3} className="border-r px-2 py-2 text-right text-base sm:text-lg font-semibold" style={{ ...line, color: INK }}>
                Grand Total{gstNote ? <span className="ml-1 text-xs font-medium">({gstNote})</span> : null}
              </td>
              <td className={`${cell} py-2 text-right tabular-nums text-base sm:text-lg font-black text-black`} style={line}>{rsP(totals.grandTotal).rs}</td>
              <td className="px-1 py-2 text-center tabular-nums font-black text-black">{rsP(totals.grandTotal).p}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Amount in words + payment / advance / balance lines */}
      <div className="mt-3 grid gap-3 sm:grid-cols-2 text-sm">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: INK }}>Amount in words</div>
          <div className="font-semibold italic leading-relaxed break-words text-black">{numberToWords(totals.grandTotal)}</div>
          {!hidePayment && (
            <div className="mt-1 text-[11px] font-semibold text-zinc-600 uppercase">
              Mode: {paymentLabel}{upiViaOf(order) ? ` · via ${upiViaOf(order)}` : ""}
            </div>
          )}
        </div>
        {payRows.length > 0 && (
          <div className="space-y-1">
            {payRows.map((r, i) => (
              <div key={i} className="flex justify-between gap-3">
                <span className="text-zinc-700 font-medium min-w-0 break-words whitespace-pre-wrap">{r.label}</span>
                <span
                  className={`tabular-nums shrink-0 whitespace-nowrap ${r.strong ? "font-bold" : "font-semibold"} ${
                    r.tone === "good" ? "text-emerald-700" : r.tone === "bad" ? "text-rose-700" : "text-black"
                  }`}
                >
                  {r.value}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Terms + signatures */}
      <div className="mt-4 flex justify-between items-start gap-4 text-sm">
        <div className="space-y-0.5">
          {notes ? <p className="whitespace-pre-wrap font-semibold text-black">Note: {notes}</p> : null}
          {(isQuote ? QUOTATION_TERMS : DEFAULT_INVOICE_TERMS).map((term, idx) => (
            <p key={idx} className="font-medium text-black">{term}</p>
          ))}
        </div>
        <p className="font-bold uppercase whitespace-nowrap" style={{ color: INK }}>for {BRAND_EN}</p>
      </div>
      <div className="mt-12 flex justify-between items-end gap-4 text-sm">
        <p className="border-t border-zinc-400 pt-1 px-2">{isQuote ? "Customer" : "Buyer's Signature"}</p>
        <p className="border-t border-zinc-400 pt-1 px-2">Authorised Signatory</p>
      </div>

      <div className="mt-6 pt-2 border-t border-zinc-200 text-center text-[9px] text-zinc-400">
        Powered by Cenexa Systems
      </div>
    </div>
  );
}
