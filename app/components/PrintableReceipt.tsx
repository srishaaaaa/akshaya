"use client";

import React from "react";
import {
  BRAND_GSTIN,
  DEFAULT_SHOP_PROFILE,
  getShopProfile,
  DEFAULT_INVOICE_TERMS,
} from "@/lib/brand";
import { formatINR } from "@/lib/money";
import { getOrderTotals, numberToWords } from "@/lib/orderTotals";
import { buildPaymentRows, paymentModeLabel, upiViaOf } from "@/lib/paymentRows";

/** Invoice logo: the blue-on-white print logo (public/logo-print.png), else the shop logo, else the shop name.
 *  Thermal receipts never print a logo. */
const PRINT_LOGO = "/logo-print.png";

function PrintLogo({ className, fallback, logo, alt }: { className: string; fallback: React.ReactNode; logo: string; alt: string }) {
  const sources = [PRINT_LOGO, logo].filter((s, i, a) => s && a.indexOf(s) === i);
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
    <img ref={ref} key={sources[idx]} src={sources[idx]} alt={alt} className={className} onError={() => setIdx((i) => i + 1)} />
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
    sale_channel?: string | null;
    items?: PrintableReceiptItem[];
  };
  paper?: string;
  size?: string;
}

export default function PrintableReceipt({ order, paper, size }: PrintableReceiptProps) {
  // Each bill prints the shop profile of the counter it was billed at (Retail or Wholesale).
  const billNo = String(order.invoice_no || order.invoice_number || order.invoiceNo || order.id || "");
  const shop = getShopProfile(order.sale_channel === "wholesale" || /^WS-/i.test(billNo) ? "wholesale" : "retail");
  const BRAND_EN = shop.name || DEFAULT_SHOP_PROFILE.name;
  const BRAND_SUBTITLE = shop.businessType || "";
  const BRAND_ADDRESS = shop.address || "";
  const BRAND_EMAIL = shop.email || "";
  const BRAND_LOGO = shop.logoUrl || "";
  const BRAND_PRIMARY_PHONE_DISPLAY = shop.phone || "";
  const BRAND_SECONDARY_PHONE_DISPLAY = shop.shopContact || shop.phone || "";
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

  // Single derived rule: CREDIT INVOICE until COMPLETED, then TAX INVOICE
  const isSettled =
    String(order.status || "").toUpperCase() === "COMPLETED" ||
    order.credit_status === "paid" ||
    totals.balance === 0;
  const isUnsettledCredit = isCredit && !isSettled;
  const title = isUnsettledCredit
    ? "CREDIT INVOICE"
    : isAdvance && !isSettled
    ? "ADVANCE RECEIPT"
    : isGst
    ? "TAX INVOICE"
    : "INVOICE";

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


  const payRows = buildPaymentRows(order);

  if (paper === "thermal") {
    const roll = size === "58" ? 58 : 80;
    const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const num = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const line = <div className="my-1 border-t border-dashed border-black" />;
    const dbl = <div className="my-1 border-t-[3px] border-double border-black" />;
    const lines = receiptItems.map((item) => {
      const unitPrice = Number(item.snapshot_price ?? (item as any).price ?? (item as any).rate ?? 0);
      const qty = Number(item.quantity ?? (item as any).qty ?? 1);
      const name = item.snapshot_name || (item as any).name || (item as any).product_name || "Item";
      return { name, qty, unitPrice };
    });
    const itemCount = lines.reduce((n, l) => n + l.qty, 0);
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
          <PrintLogo
            logo={BRAND_LOGO}
            alt={BRAND_EN}
            className="mx-auto mb-1 block h-auto max-h-[20mm] w-[70%] object-contain"
            fallback={<h1 className="text-[1.5em] font-black uppercase tracking-tight">{BRAND_EN}</h1>}
          />
          {BRAND_SUBTITLE && <p className="font-bold">{BRAND_SUBTITLE}</p>}
          {BRAND_ADDRESS && <p className="text-[0.92em] leading-tight">{BRAND_ADDRESS}</p>}
          {(BRAND_SECONDARY_PHONE_DISPLAY || BRAND_PRIMARY_PHONE_DISPLAY) && (
            <p className="text-[0.92em] leading-tight">
              Ph: {[BRAND_SECONDARY_PHONE_DISPLAY, BRAND_PRIMARY_PHONE_DISPLAY].filter((v, i, a) => v && a.indexOf(v) === i).join(", ")}
            </p>
          )}
          {BRAND_EMAIL && <p className="text-[0.92em] leading-tight break-all">{BRAND_EMAIL}</p>}
          <p className="text-[0.92em] font-bold">GSTIN: {BRAND_GSTIN}</p>
        </div>

        {line}
        <p className="text-center font-black tracking-[0.2em] text-[1.1em]">{title}</p>
        {line}

        {/* Bill details */}
        {row(`No: ${displayInvoiceId}`, "")}
        {row(`Date: ${date}`, time)}
        <p className="break-words">
          M/s. {order.customer_name?.trim() || "Cash Customer"}
          {order.customer_phone ? ` · ${order.customer_phone}` : ""}
        </p>

        {line}
        {/* Item table */}
        <table className="w-full table-fixed border-collapse">
          <colgroup>
            <col />
            <col className={roll === 58 ? "w-[6ch]" : "w-[7ch]"} />
            <col className={roll === 58 ? "w-[8ch]" : "w-[10ch]"} />
            <col className={roll === 58 ? "w-[9ch]" : "w-[11ch]"} />
          </colgroup>
          <thead>
            <tr className="font-black">
              <th className="text-left font-black">Particulars</th>
              <th className="text-center font-black">Kg</th>
              <th className="text-right font-black">Rate/Kg</th>
              <th className="text-right font-black">Rs.</th>
            </tr>
            <tr><td colSpan={4}>{line}</td></tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="align-top">
                <td className="break-words pr-1 py-0.5">{l.name}</td>
                <td className="text-center tabular-nums py-0.5">{l.qty.toFixed(3)}</td>
                <td className="text-right tabular-nums py-0.5">{num(l.unitPrice)}</td>
                <td className="text-right tabular-nums py-0.5">{num(l.unitPrice * l.qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {line}
        {row(`Items: ${lines.length}   Kg: ${itemCount.toFixed(3)}`, money(totals.subtotal))}
        {totals.manualDiscount > 0 && row(`Discount${totals.discountType === "PERCENT" && totals.discountValue > 0 ? ` (${totals.discountValue}%)` : ""}`, `-${money(totals.manualDiscount)}`)}
        {totals.couponDiscount > 0 && row(`Coupon${(order as any).coupon_code ? ` ${(order as any).coupon_code}` : ""}`, `-${money(totals.couponDiscount)}`)}
        {totals.discount > 0 && totals.manualDiscount === 0 && totals.couponDiscount === 0 && row("Discount", `-${money(totals.discount)}`)}
        {totals.gstAmount > 0 && (
          <>
            {row(`CGST @ ${totals.gstPercent / 2}%`, money(totals.cgst))}
            {row(`SGST @ ${totals.gstPercent / 2}%`, money(totals.sgst))}
          </>
        )}
        {totals.deliveryFee > 0 && row("Delivery", money(totals.deliveryFee))}

        {dbl}
        {row(totals.gstAmount > 0 ? (totals.taxMode === "exclusive" ? "GRAND TOTAL (GST added)" : "GRAND TOTAL (incl. GST)") : "GRAND TOTAL", money(totals.grandTotal), "text-[1.35em] font-black")}
        {dbl}

        {/* Payment */}
        <div className="space-y-0.5">
          {payRows.map((r, i) => (
            <div key={i}>{row(r.label, r.value, r.strong ? "font-black" : "")}</div>
          ))}
          {upiViaOf(order) && <p>via {upiViaOf(order)}</p>}
        </div>

        {line}
        <div className="text-center">
          {DEFAULT_INVOICE_TERMS.map((term, idx) => (
            <p key={idx}>{term}</p>
          ))}
        </div>
        <p className="text-right font-bold mt-2">for {BRAND_EN.toUpperCase()}</p>
        <div className="mt-6 flex justify-between text-[0.9em]">
          <span>Buyer&apos;s Signature</span>
          <span>Authorised Signatory</span>
        </div>
        <p className="text-center mt-2">* * *</p>
      </div>
    );
  }

  // ---- A4 / A5: laid out like the Akshaya Products bill book ----
  const INK = "#002A9A";
  const kg = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const rsP = (n: number) => {
    const fixed = (Math.round(n * 100) / 100).toFixed(2);
    const [rs, p] = fixed.split(".");
    return { rs: Number(rs).toLocaleString("en-IN"), p };
  };
  const phones = [BRAND_SECONDARY_PHONE_DISPLAY, BRAND_PRIMARY_PHONE_DISPLAY]
    .filter((v, i, a) => v && a.indexOf(v) === i)
    .join(", ");
  const bookDate = (() => {
    const d = new Date(order.created_at || order.bill_date || new Date());
    return isNaN(d.getTime())
      ? formattedDate
      : `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
  })();
  const partyGst = String((order as any).customer_gstin || (order as any).party_gst_no || "").trim();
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
    if (totals.gstAmount > 0) {
      extraRows.push({ label: `CGST @ ${totals.gstPercent / 2}%`, value: totals.cgst });
      extraRows.push({ label: `SGST @ ${totals.gstPercent / 2}%`, value: totals.sgst });
    }
    if (totals.deliveryFee > 0) extraRows.push({ label: "Delivery", value: totals.deliveryFee });
  }
  const minRows = size === "a5" ? 6 : 10;
  const blankRows = Math.max(0, minRows - receiptItems.length);
  const cell = "border-r px-2 align-top";
  const line = { borderColor: INK };

  return (
    <div
      className="invoice-sheet w-full max-w-[210mm] mx-auto bg-white p-3.5 sm:p-6 md:p-8 font-sans text-black border border-zinc-200 rounded-lg print:border-none print:p-0 print:m-0 print:max-w-none"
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
      <div className="flex flex-col sm:flex-row sm:justify-between gap-1 text-[11px] font-semibold" style={{ color: INK }}>
        <span>GSTIN : {BRAND_GSTIN}</span>
        <div className="sm:text-right">
          {phones && <div>Phone: {phones}</div>}
          {BRAND_EMAIL && <div className="font-medium">E-Mail: {BRAND_EMAIL}</div>}
        </div>
      </div>

      {/* Logo, name, tagline, address */}
      <div className="mt-2 text-center">
        <PrintLogo
            logo={BRAND_LOGO}
            alt={BRAND_EN}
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
          className={`mt-2 inline-block px-3 py-0.5 text-[11px] font-black rounded uppercase tracking-[0.2em] border ${
            isUnsettledCredit ? "bg-amber-50 text-amber-900 border-amber-400" : "bg-white"
          }`}
          style={isUnsettledCredit ? undefined : { color: INK, borderColor: INK }}
        >
          {title}
        </span>
      </div>

      {/* No. / Date */}
      <div className="mt-3 flex justify-between items-end gap-4 text-sm" style={{ color: INK }}>
        <div>
          No. <span className="font-mono font-bold text-black">{displayInvoiceId}</span>
        </div>
        <div className="text-right">
          Date: <span className="font-bold text-black">{bookDate}</span>
          <div className="text-[10px] text-zinc-500">{formattedTime}</div>
        </div>
      </div>

      {/* M/s. box */}
      <div className="mt-2 rounded-xl border-2 px-3 py-2 text-sm space-y-1.5" style={line}>
        <div className="flex gap-2 border-b border-dotted pb-1" style={line}>
          <span style={{ color: INK }}>M/s.</span>
          <span className="font-semibold">{order.customer_name?.trim() || "Cash Customer"}</span>
        </div>
        <div className="border-b border-dotted pb-1 min-h-[1.5em] text-xs" style={line}>
          {order.customer_phone ? `Ph: +91 ${order.customer_phone}` : ""}
        </div>
        <div className="border-b border-dotted pb-1 min-h-[1.5em] text-xs break-words" style={line}>
          {order.customer_address || ""}
        </div>
        <div className="flex gap-2 border-b border-dotted pb-1 text-xs" style={line}>
          <span style={{ color: INK }}>Party GST No.</span>
          <span className="font-mono font-semibold">{partyGst}</span>
        </div>
      </div>

      {/* Items table */}
      <div className="mt-3 rounded-xl border-2 overflow-hidden" style={line}>
        <table className="w-full table-fixed border-collapse text-xs sm:text-sm">
          <colgroup>
            <col />
            <col className="w-[17%]" />
            <col className="w-[17%]" />
            <col className="w-[15%]" />
            <col className="w-[7%]" />
          </colgroup>
          <thead>
            <tr className="font-semibold text-center leading-tight" style={{ color: INK }}>
              <th rowSpan={2} className="border-r border-b-2 px-2 py-1.5 font-semibold" style={line}>Particulars</th>
              <th rowSpan={2} className="border-r border-b-2 px-1 py-1.5 font-semibold" style={line}>Weight<br />Kg. Gr.</th>
              <th rowSpan={2} className="border-r border-b-2 px-1 py-1.5 font-semibold" style={line}>Rate Per<br />Kg.</th>
              <th colSpan={2} className="border-b px-1 pt-1.5 font-semibold" style={line}>Amount</th>
            </tr>
            <tr className="text-center text-[11px]" style={{ color: INK }}>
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
              return (
                <tr key={index}>
                  <td className={`${cell} py-1.5 break-words font-medium`} style={line}>{name}</td>
                  <td className={`${cell} py-1.5 text-center tabular-nums`} style={line}>{kg(qty)}</td>
                  <td className={`${cell} py-1.5 text-right tabular-nums`} style={line}>{formatINR(unitPrice)}</td>
                  <td className={`${cell} py-1.5 text-right tabular-nums font-semibold`} style={line}>{amt.rs}</td>
                  <td className="px-1 py-1.5 text-center tabular-nums align-top">{amt.p}</td>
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
                  <td colSpan={3} className="border-r px-2 py-1 text-right text-xs" style={{ ...line, color: INK }}>{r.label}</td>
                  <td className={`${cell} py-1 text-right tabular-nums`} style={line}>{r.minus ? `-${v.rs}` : v.rs}</td>
                  <td className="px-1 py-1 text-center tabular-nums">{v.p}</td>
                </tr>
              );
            })}
            <tr className="border-t-2" style={line}>
              <td colSpan={3} className="border-r px-2 py-2 text-right text-base font-semibold" style={{ ...line, color: INK }}>
                Grand Total
              </td>
              <td className={`${cell} py-2 text-right tabular-nums text-base font-black`} style={line}>{rsP(totals.grandTotal).rs}</td>
              <td className="px-1 py-2 text-center tabular-nums font-black">{rsP(totals.grandTotal).p}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Amount in words + payment / advance / balance lines */}
      <div className="mt-3 grid gap-3 sm:grid-cols-2 text-xs">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: INK }}>Amount in words</div>
          <div className="font-semibold italic leading-relaxed break-words">{numberToWords(totals.grandTotal)}</div>
          <div className="mt-1 text-[10px] text-zinc-500 uppercase">
            Mode: {paymentLabel}{upiViaOf(order) ? ` · via ${upiViaOf(order)}` : ""}
          </div>
        </div>
        {payRows.length > 0 && (
          <div className="space-y-1">
            {payRows.map((r, i) => (
              <div key={i} className="flex justify-between gap-3">
                <span className="text-zinc-600 font-medium min-w-0 break-words whitespace-pre-wrap">{r.label}</span>
                <span
                  className={`tabular-nums shrink-0 whitespace-nowrap ${r.strong ? "font-bold" : "font-medium"} ${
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
      <div className="mt-4 flex justify-between items-start gap-4 text-xs">
        <div className="space-y-0.5">
          {DEFAULT_INVOICE_TERMS.map((term, idx) => (
            <p key={idx} className="font-medium">{term}</p>
          ))}
        </div>
        <p className="font-bold uppercase whitespace-nowrap" style={{ color: INK }}>for {BRAND_EN}</p>
      </div>
      <div className="mt-12 flex justify-between items-end gap-4 text-xs">
        <p className="border-t border-zinc-400 pt-1 px-2">Buyer&apos;s Signature</p>
        <p className="border-t border-zinc-400 pt-1 px-2">Authorised Signatory</p>
      </div>

      <div className="mt-6 pt-2 border-t border-zinc-200 text-center text-[9px] text-zinc-400">
        Powered by Cenexa Systems
      </div>
    </div>
  );
}
