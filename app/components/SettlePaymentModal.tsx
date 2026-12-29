"use client";

import { soldQtyCaption } from "@/lib/inventory";
import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { SettlementPayment } from "@/lib/completeOrder";
import { getOrderTotals } from "@/lib/orderTotals";

interface Props {
  open: boolean;
  title: string;
  /** Amount still to be collected. */
  balance: number;
  /** The credit bill being settled - shown in the same layout as the "Bill Generated" popup. */
  order?: any | null;
  busy?: boolean;
  onConfirm: (payment: SettlementPayment) => void;
  onClose: () => void;
}

const inr = (n: number) =>
  Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n: number) => `₹${inr(n)}`;

export default function SettlePaymentModal({ open, title, balance, order, busy, onConfirm, onClose }: Props) {
  const [mode, setMode] = useState<"CASH" | "GPAY" | "SPLIT">("CASH");
  const [cash, setCash] = useState("");
  const [gpay, setGpay] = useState("");
  const [amount, setAmount] = useState("");
  const [payKey, setPayKey] = useState("");

  useEffect(() => {
    if (open) {
      setMode("CASH");
      setCash("");
      setGpay("");
      setAmount(String(Math.round(balance * 100) / 100));
      // One key per time the window is opened: pressing Confirm twice never records two payments.
      setPayKey(`PAY:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const cashN = Number(cash) || 0;
  const gpayN = Number(gpay) || 0;
  const payNow = Math.round((Number(amount) || 0) * 100) / 100;
  const amountOk = payNow > 0 && payNow <= Math.round(balance * 100) / 100;
  const leftAfter = Math.round((balance - payNow) * 100) / 100;
  const diff = Math.round((payNow - (cashN + gpayN)) * 100) / 100;
  const splitOk = mode !== "SPLIT" || diff === 0;

  const bt = order ? getOrderTotals(order) : null;
  const invoiceNo = order ? order.invoiceNo || order.invoice_no || order.id : "";
  const items: any[] = order && Array.isArray(order.items) ? order.items : [];
  const dueRaw = order ? order.credit_due_date || order.due_date : null;
  const due = dueRaw ? new Date(String(dueRaw)) : null;

  const fieldLabel = "mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-gray-600";
  const moneyInput = "h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm font-bold tabular-nums text-black focus:border-[#2F6FED] focus:outline-none";
  const row = (l: string, v: string, cls = "") => (
    <div key={l} className="flex justify-between items-center text-xs">
      <span className="font-semibold text-gray-600">{l}</span>
      <span className={`font-bold text-black ${cls}`}>{v}</span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[400] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="flex flex-col gap-4 w-full max-w-[640px] min-w-0 bg-white rounded-2xl shadow-2xl p-4 sm:p-5 max-h-[94dvh] overflow-y-auto animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex justify-between items-center pb-2 border-b border-black/10">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-black tracking-tight">Bill Generated</h1>
              {bt && (
                <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded ${bt.gstAmount > 0 ? "bg-[#2F6FED]/10 text-shop" : "bg-black/5 text-[#111827]"}`}>
                  {bt.gstAmount > 0 ? "GST" : "Non-GST"}
                </span>
              )}
            </div>
            <p className="text-sm font-black tracking-wider text-[#001F73] mt-0.5">{invoiceNo ? `#${invoiceNo}` : title}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#002A9A] hover:border-[#002A9A] hover:text-white transition-colors cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Payment receipt card */}
        <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-xs space-y-3">
          <div className="text-[10px] font-extrabold text-gray-500 uppercase tracking-widest border-b border-gray-100 pb-2 flex justify-between items-center">
            <span>Payment Receipt</span>
            <span className="text-[9px] font-black text-shop bg-black/5 px-2 py-0.5 rounded">Credit · Unpaid</span>
          </div>

          {bt && (
            <div className="space-y-1.5 pb-2 border-b border-dashed border-gray-200">
              {row("Subtotal", money(bt.subtotal))}
              {bt.manualDiscount > 0 &&
                row(`Manual Discount${bt.discountType === "PERCENT" && bt.discountValue > 0 ? ` (${bt.discountValue}%)` : ""}`, `-${money(bt.manualDiscount)}`, "text-shop")}
              {bt.couponDiscount > 0 &&
                row(`Coupon${order?.coupon_code ? ` (${order.coupon_code})` : ""}`, `-${money(bt.couponDiscount)}`, "text-shop")}
              {bt.gstAmount > 0 ? (
                <>
                  {row(bt.taxMode === "exclusive" ? "Taxable Amount (before GST)" : "Taxable Amount", money(bt.taxableAmount))}
                  {row(`GST @ ${bt.gstPercent}% (${bt.taxMode === "exclusive" ? "added" : "included"})`, money(bt.gstAmount))}
                  {row(`CGST @ ${bt.gstPercent / 2}%`, money(bt.cgst))}
                  {row(`SGST @ ${bt.gstPercent / 2}%`, money(bt.sgst))}
                </>
              ) : (
                row("GST", "Non-GST bill")
              )}
              {bt.deliveryFee > 0 && row("Delivery", money(bt.deliveryFee))}
            </div>
          )}

          <div className="flex justify-between items-center text-xs">
            <span className="font-semibold text-gray-600">Grand Total</span>
            <span className="text-xl font-black text-black">{money(bt ? bt.grandTotal : balance)}</span>
          </div>

          <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 sm:p-3.5 flex justify-between items-center">
            <span className="text-xs font-bold text-amber-900">Balance Due (on credit)</span>
            <span className="text-base sm:text-lg font-black text-amber-900">{money(balance)}</span>
          </div>

          {due && !isNaN(due.getTime()) && (
            <div className="flex justify-between items-center text-xs">
              <span className="font-semibold text-gray-600">Payment Due Date</span>
              <span className="font-black text-black">
                {due.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
              </span>
            </div>
          )}
        </div>

        {/* Collect payment */}
        <div className="space-y-4 rounded-xl border border-[#2F6FED]/30 bg-[#2F6FED]/5 p-4 sm:p-5">
          <div className="border-b border-[#2F6FED]/30 pb-2 text-[10px] font-extrabold uppercase tracking-widest text-gray-600">
            How is the customer paying {money(payNow)}?
          </div>
          <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-[176px_minmax(0,1fr)]">
            <label className="block">
              <span className={fieldLabel}>Amount received now</span>
              <span className="relative block max-w-[176px]">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-black/65">₹</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setCash("");
                    setGpay("");
                  }}
                  className={`${moneyInput} pl-7`}
                />
              </span>
            </label>
            <div className="min-w-0">
              <span className={fieldLabel}>Payment method</span>
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="Payment method">
                {(["CASH", "GPAY", "SPLIT"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                    className={`h-10 rounded-lg border text-xs font-black cursor-pointer ${
                      mode === m ? "border-[#002A9A] bg-[#002A9A] text-white" : "border-gray-200 bg-white text-gray-700 hover:border-[#2F6FED]"
                    }`}
                  >
                    {m === "GPAY" ? "UPI" : m === "CASH" ? "Cash" : "Split"}
                  </button>
                ))}
              </div>
            </div>
            <p className={`text-[11px] font-bold sm:col-span-2 ${amountOk ? "text-black" : "text-rose-600"}`}>
              {amountOk
                ? leftAfter > 0
                  ? `Part payment. ${money(leftAfter)} will stay outstanding on this invoice.`
                  : "Full payment. This bill will be marked as paid."
                : `Enter an amount between ₹0.01 and ${money(balance)}.`}
            </p>
          </div>

          {mode === "SPLIT" && (
            <div className="rounded-lg border border-[#2F6FED]/30 bg-white p-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className={fieldLabel}>Cash ₹</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    value={cash}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCash(v);
                      setGpay(v === "" ? "" : String(Math.max(0, Math.round((payNow - (Number(v) || 0)) * 100) / 100)));
                    }}
                    className={moneyInput}
                  />
                </label>
                <label className="block">
                  <span className={fieldLabel}>UPI ₹</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    value={gpay}
                    onChange={(e) => {
                      const v = e.target.value;
                      setGpay(v);
                      setCash(v === "" ? "" : String(Math.max(0, Math.round((payNow - (Number(v) || 0)) * 100) / 100)));
                    }}
                    className={moneyInput}
                  />
                </label>
              </div>
              <p className={`mt-2 text-[11px] font-bold ${diff === 0 ? "text-emerald-600" : "text-rose-600"}`}>
                {diff === 0 ? "Split matches the amount" : diff > 0 ? `₹${inr(diff)} still short` : `₹${inr(-diff)} extra`}
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 border-t border-[#2F6FED]/30 pt-4">
            <button type="button" onClick={onClose} className="h-10 rounded-lg border border-gray-300 bg-white px-3 text-[11px] font-bold uppercase tracking-wider text-black hover:bg-gray-50 cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              disabled={!splitOk || !amountOk || busy}
              onClick={() => onConfirm({ mode, cash: cashN, gpay: gpayN, amount: payNow, key: payKey })}
              className="h-10 rounded-lg bg-[#002A9A] px-3 max-sm:whitespace-nowrap max-sm:px-1.5 max-sm:tracking-normal text-[11px] font-bold uppercase tracking-wider text-white hover:bg-[#001F73] disabled:opacity-40 cursor-pointer"
            >
              {busy ? "Saving…" : "Confirm Payment"}
            </button>
          </div>
        </div>

        {/* Items */}
        {items.length > 0 && (
          <div className="bg-white rounded-xl p-4 sm:p-5 border border-black/10 shadow-xs space-y-3">
            <div className="text-[10px] font-extrabold text-gray-500 uppercase tracking-widest border-b border-gray-100 pb-2">Items Sold</div>
            <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1">
              {items.map((item, idx) => (
                <div key={idx} className="flex justify-between items-center text-xs py-1 border-b border-gray-50 last:border-none">
                  <span className="font-semibold text-black">
                    {item.name}{" "}
                    <span className="text-gray-500 font-bold text-[10px] ml-1">
                      {soldQtyCaption(Number(item.qty) || 1, (item as { unit?: string | null }).unit, (item as { sell_type?: string | null }).sell_type, Number(item.price) || 0, (item as { tier_qty_base?: number | null }).tier_qty_base)}
                    </span>
                  </span>
                  <span className="font-bold text-black">{money((Number(item.price) || 0) * (Number(item.qty) || 1))}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
