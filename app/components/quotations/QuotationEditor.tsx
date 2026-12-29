"use client";

import React, { useMemo, useState } from "react";
import { FileText, Loader2, Plus, Trash2, X } from "lucide-react";
import LineGstControl from "@/app/components/billing/LineGstControl";
import GstSummary from "@/app/components/billing/GstSummary";
import { gstinProblem, saleTypeLabel, type SaleType, type TaxMode } from "@/lib/gst";
import CatalogPicker, { QtyCounter, type PickedItem, type PickerEntry } from "@/app/components/billing/CatalogPicker";
import DateParts from "@/app/components/DateParts";
import { formatBaseQty, measureOf, type Unit } from "@/lib/inventory";
import { addDaysIso, isoToday, quotationTotals, QUOTATION_VALID_DAYS, type Quotation, type QuotationInput, type QuotationLine } from "@/lib/quotations";
import { checkCoupon, saveQuotation } from "@/app/pos/actions";
import CouponSelect from "@/app/components/billing/CouponSelect";
import { L } from "@/app/components/i18n/LangToggle";
import type { UiLang } from "@/lib/i18n";

const label = "flex h-4 items-center text-[10px] font-black uppercase tracking-[0.15em] text-black mb-1.5 whitespace-nowrap";
const box =
  "w-full h-10 rounded-lg border border-black/15 bg-white px-3 text-sm font-semibold text-black placeholder:font-normal placeholder:text-black/60 focus:border-[#2F6FED] focus:outline-none";
const cell =
  "w-full h-9 rounded-md border border-black/15 bg-white px-2 text-xs font-semibold text-black focus:border-[#2F6FED] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none";
const money = (n: number) => `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Row = QuotationLine & { key: string; qtyText: string; rateText: string; rateEdited?: boolean };

const toRow = (l: QuotationLine): Row => ({
  ...l,
  key: Math.random().toString(36).slice(2),
  qtyText: String(l.quantity ?? ""),
  rateText: String(l.rate ?? ""),
  // A saved quotation keeps its quoted rates when the Retail / Wholesale choice changes.
  rateEdited: Boolean(l.id),
});

/** Size / unit shown beside the quantity: "100 g each" for a fixed loose size, the pack type, or the loose unit. */
function unitText(l: QuotationLine): string {
  if (l.sell_type === "LOOSE" && l.tier_qty_base && l.unit) return `× ${formatBaseQty(l.tier_qty_base, measureOf(l.unit as Unit))}`;
  return l.unit || "";
}

/**
 * New / edit quotation window. Starts from the current bill (customer + items) or a saved quotation.
 * Extra items come from the same Catalog picker the bill uses. Saving never touches stock.
 */
export default function QuotationEditor({
  initial,
  quotationNo,
  pickerEntriesBySaleType,
  shopGst,
  categories,
  onSaved,
  onClose,
  lang = "en",
}: {
  /** Billing's English / தமிழ் choice (only the Create button label follows it). */
  lang?: UiLang;
  initial: QuotationInput;
  quotationNo?: string;
  /** The catalog priced as Retail and as Wholesale; the quotation uses its own choice. */
  pickerEntriesBySaleType: Record<SaleType, PickerEntry[]>;
  /** GST for a typed custom line (shop default). */
  shopGst: { gstOn: boolean; rate: number; mode: TaxMode };
  categories: string[];
  onSaved: (q: Quotation) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState(() => ({
    ...initial,
    sale_type: (initial.sale_type === "WHOLESALE" ? "WHOLESALE" : "RETAIL") as SaleType,
    delivery_charge: Number(initial.delivery_charge) || 0,
    valid_until: initial.valid_until || addDaysIso(initial.quotation_date || isoToday(), QUOTATION_VALID_DAYS),
  }));
  const saleType: SaleType = "RETAIL"; // single panel: one price list
  const pickerEntries = pickerEntriesBySaleType[saleType];
  const defaultTax = { gst_rate: shopGst.gstOn ? Number(shopGst.rate) || 0 : 0, tax_mode: shopGst.mode };
  const [rows, setRows] = useState<Row[]>(() => initial.items.map(toRow));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const isEdit = Boolean(initial.id);

  const set = <K extends keyof QuotationInput>(k: K, v: QuotationInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const patchRow = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const lines: QuotationLine[] = rows.map(({ key: _k, qtyText, rateText, rateEdited: _e, ...r }) => ({
    ...r,
    quantity: Number(qtyText) || 0,
    rate: Number(rateText) || 0,
    gst_rate: r.gst_rate ?? defaultTax.gst_rate,
    tax_mode: r.tax_mode ?? defaultTax.tax_mode,
    price_type: r.price_type ?? saleType,
  }));
  const totals = useMemo(() => quotationTotals({ ...form, items: lines }), [form, lines]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A line that is weighed (old per-kg loose): its quantity is a weight, typed, not counted. */
  const isWeighed = (r: QuotationLine) => r.sell_type === "LOOSE" && !r.price_tier_id && Boolean(r.stock_item_id);

  /**
   * Which rows the catalog shows ticked: the first row for each catalog option / loose size.
   * Custom lines, and lines whose item is no longer in the catalog, are listed under the catalog instead.
   */
  const { selection, linkKey } = useMemo(() => {
    const sel: PickedItem[] = [];
    const link = new Map<string, string>(); // row key -> catalog key
    const used = new Set<string>();
    for (const r of rows) {
      if (!r.stock_item_id) continue;
      const entry = pickerEntries.find((e) => e.stockItemId === r.stock_item_id);
      if (!entry) continue;
      const tier = r.price_tier_id ? entry.priceTiers?.find((t) => t.id === r.price_tier_id) : undefined;
      if (r.price_tier_id && !tier) continue;
      const k = tier ? `${entry.id}#${tier.id}` : entry.id;
      if (used.has(k)) continue;
      used.add(k);
      link.set(r.key, k);
      sel.push({ entry, tier, qty: Math.max(1, Math.round(Number(r.qtyText) || 1)) });
    }
    return { selection: sel, linkKey: link };
  }, [rows, pickerEntries]);
  const catalogKeyOf = (p: PickedItem) => (p.tier ? `${p.entry.id}#${p.tier.id}` : p.entry.id);
  const otherRows = rows.filter((r) => !linkKey.has(r.key));

  /** A tick, untick or quantity change in the catalog: new ticks become lines, unticked lines go, rates stay as typed. */
  const onPick = (picks: PickedItem[]) => {
    const chosen = new Map(picks.map((p) => [catalogKeyOf(p), p] as const));
    setRows((rs) => {
      const next: Row[] = [];
      const seen = new Set<string>();
      for (const r of rs) {
        const k = linkKey.get(r.key);
        if (!k) {
          next.push(r);
          continue;
        }
        const p = chosen.get(k);
        if (!p) continue; // unticked: removed from the quotation
        seen.add(k);
        const same = Math.max(1, Math.round(Number(r.qtyText) || 1)) === p.qty;
        next.push(isWeighed(r) || same ? r : { ...r, qtyText: String(p.qty) });
      }
      for (const [k, { entry, tier, qty }] of chosen) {
        if (seen.has(k)) continue;
        const loose = entry.sellType === "LOOSE";
        next.push(
          toRow({
            product_id: entry.baseId || null,
            stock_item_id: entry.stockItemId || null,
            price_tier_id: tier?.id || null,
            tier_qty_base: tier?.qtyBase ?? null,
            sell_type: entry.sellType || null,
            name: entry.name,
            quantity: loose && !tier ? 1 : qty,
            unit: loose ? entry.unit || "kg" : entry.sellType ? (entry.packType || "pack").toLowerCase() : null,
            rate: tier ? Number(tier.price) || 0 : Number(entry.price) || 0,
            image_url: tier ? tier.imageUrl || null : entry.imageUrl || null,
            gst_rate: entry.gstRate ?? defaultTax.gst_rate,
            tax_mode: entry.taxMode ?? defaultTax.tax_mode,
            hsn_code: entry.hsnCode || null,
            price_type: entry.priceType || "RETAIL",
          }),
        );
      }
      return next;
    });
  };

  /** Rate (and, for weighed loose, the weight) + amount on a ticked catalog line. */
  const lineExtra = (p: PickedItem) => {
    const k = catalogKeyOf(p);
    const r = rows.find((x) => linkKey.get(x.key) === k);
    if (!r) return null;
    return (
      <div onClick={(e) => e.stopPropagation()} className="flex shrink-0 items-center gap-2">
        {isWeighed(r) && (
          <label className="flex items-center gap-1 text-[10px] font-black uppercase text-black/80">
            <input className={`${cell.replace("w-full", "w-20")} text-center`} type="number" min="0" step="any" value={r.qtyText} aria-label={`Quantity of ${r.name}`}
              onWheel={(e) => e.currentTarget.blur()} onChange={(e) => patchRow(r.key, { qtyText: e.target.value })} />
            {r.unit}
          </label>
        )}
        <label className="flex items-center gap-1.5 whitespace-nowrap text-[10px] font-black uppercase tracking-wider text-black/80">
          Rate ₹
          <input className={`${cell.replace("w-full", "w-20")} text-right`} type="number" min="0" step="any" value={r.rateText} aria-label={`Rate of ${r.name}`}
            onWheel={(e) => e.currentTarget.blur()} onChange={(e) => patchRow(r.key, { rateText: e.target.value, rateEdited: true })} />
        </label>
        <div className="w-[76px]">
          <LineGstControl
            idPrefix={`q-${r.key}`}
            rate={r.gst_rate ?? defaultTax.gst_rate}
            mode={r.tax_mode ?? defaultTax.tax_mode}
            onChange={(t) => patchRow(r.key, t)}
          />
        </div>
        <span className="w-20 text-right font-mono text-xs font-black text-black">{money((Number(r.qtyText) || 0) * (Number(r.rateText) || 0))}</span>
      </div>
    );
  };

  /**
   * Retail ↔ Wholesale on the quotation: catalog lines take the other list's price (rates typed by hand stay).
   * Items with no wholesale price are named and kept at the retail price only after the user agrees.
   */
  const changeSaleType = (next: SaleType) => {
    if (next === saleType) return;
    const entries = pickerEntriesBySaleType[next];
    const missing: string[] = [];
    const repriced = rows.map((r): Row => {
      if (!r.stock_item_id || r.rateEdited) return r;
      const e = entries.find((x) => x.stockItemId === r.stock_item_id);
      if (!e) return r;
      if (r.price_tier_id) {
        const t = (e.priceTiers || []).find((x) => x.qtyBase === r.tier_qty_base);
        if (!t) {
          if (next === "WHOLESALE") missing.push(r.name);
          return { ...r, price_type: "RETAIL" };
        }
        if (next === "WHOLESALE" && e.wholesaleMissing) missing.push(r.name);
        return { ...r, price_tier_id: t.id, rateText: String(Number(t.price) || 0), price_type: e.priceType || "RETAIL" };
      }
      if (next === "WHOLESALE" && e.wholesaleMissing) missing.push(r.name);
      return { ...r, rateText: String(Number(e.price) || 0), price_type: e.priceType || "RETAIL" };
    });
    if (
      missing.length > 0 &&
      !window.confirm(`No wholesale price is set for:\n• ${missing.join("\n• ")}\n\nOK: quote these at the retail price.\nCancel: stay on Retail.`)
    ) {
      return;
    }
    setRows(repriced);
    set("sale_type", next);
  };

  const gstinIssue = form.customer_gstin ? gstinProblem(form.customer_gstin) : null;

  const save = async () => {
    setError("");
    if (!form.customer_name.trim() && !form.phone) return setError("Enter the customer name or mobile number.");
    if (form.phone && form.phone.length !== 10) return setError("The mobile number must have 10 digits (or leave it empty).");
    if (gstinIssue) return setError(gstinIssue);
    if (!form.valid_until || form.valid_until < form.quotation_date) return setError("Valid Until must be on or after the quotation date.");
    if (lines.length === 0) return setError("Add at least one item.");
    const bad = lines.find((l) => !l.name.trim() || !(l.quantity > 0) || !(l.rate >= 0));
    if (bad) return setError(`Check "${bad.name || "the empty line"}": it needs a name, a quantity above 0 and a rate.`);
    const whole = lines.find((l) => (l.price_tier_id || l.sell_type === "PACKAGED") && !Number.isInteger(l.quantity));
    if (whole) return setError(`"${whole.name}" is sold in whole units; use a whole number.`);
    if (!(Number(form.delivery_charge) >= 0)) return setError("Delivery charges can't be negative.");
    setSaving(true);
    // The bill-level GST fields only summarise the lines (each line carries its own GST).
    const summary = {
      is_gst: totals.gstAmount > 0,
      gst_percentage: totals.gstPercent || 0,
      tax_mode: (totals.lineTaxMode === "exclusive" ? "exclusive" : "inclusive") as "exclusive" | "inclusive",
    };
    const res = await saveQuotation({ ...form, ...summary, sale_type: saleType, delivery_charge: Number(form.delivery_charge) || 0, items: lines }).catch((e) => ({
      error: String(e?.message || e),
      quotation: undefined,
    }));
    setSaving(false);
    if (res.error || !res.quotation) return setError(res.error || "The quotation could not be saved.");
    onSaved(res.quotation);
  };

  const itemCount = rows.length;

  return (
    <div className="fixed inset-0 z-[300] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={isEdit ? "Edit quotation" : "New quotation"}>
      {/* Compact window: fixed header, one scrolling middle, fixed footer with the total and the actions. */}
      <div className="flex h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:h-[min(88dvh,860px)] sm:rounded-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 bg-gradient-to-r from-[#E6EEFD] to-white px-4 py-2.5 sm:px-5">
          <div className="min-w-0">
            <h3 className="text-base font-black text-black leading-tight">
              <span className="mr-2 text-[10px] font-black uppercase tracking-[0.2em] text-[#002A9A]">Quotation</span>
              {isEdit ? `Edit ${quotationNo || ""}` : "New"}
            </h3>
            <p className="text-[11px] font-semibold text-black/70 truncate max-sm:whitespace-normal">A price offer, not a bill: no stock is taken. Valid {QUOTATION_VALID_DAYS} days unless changed.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-black/15 bg-white text-black hover:bg-black/5 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-3 sm:px-5">
          {error && <p role="alert" className="mb-3 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs font-bold text-[#B91C1C]">{error}</p>}

          {/* Customer + dates + selling type */}
          <div className="grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className={label}>Customer</label>
              <input className={box} value={form.customer_name} placeholder="Customer name" onChange={(e) => set("customer_name", e.target.value)} />
            </div>
            <div>
              <label className={label}>Phone</label>
              <input className={box} inputMode="numeric" value={form.phone} placeholder="10-digit mobile (optional)" maxLength={10}
                onChange={(e) => set("phone", e.target.value.replace(/\D/g, "").slice(0, 10))} />
            </div>
            <div>
              <label className={label}>GSTIN (optional)</label>
              <input className={`${box} font-mono uppercase ${gstinIssue ? "border-red-500" : ""}`} value={form.customer_gstin || ""} placeholder="e.g. 33ABCDE1234F1Z5" maxLength={15}
                aria-invalid={Boolean(gstinIssue)}
                onChange={(e) => set("customer_gstin", e.target.value.toUpperCase().replace(/\s/g, ""))} />
              {gstinIssue && <p className="mt-1 text-[10px] font-bold text-red-600">{gstinIssue}</p>}
            </div>
            <div>
              <label className={label}>Date</label>
              <DateParts className={`${box} flex cursor-pointer`} value={form.quotation_date} max={isoToday()}
                onChange={(v) => setForm((f) => ({ ...f, quotation_date: v, valid_until: f.valid_until && f.valid_until >= v ? f.valid_until : addDaysIso(v, QUOTATION_VALID_DAYS) }))} />
            </div>
            <div>
              <label className={label}>Valid until</label>
              <DateParts className={`${box} flex cursor-pointer`} value={form.valid_until} min={form.quotation_date} onChange={(v) => set("valid_until", v)} />
            </div>
          </div>

          {/* Items */}
          <div className="mt-4 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-sm font-black text-black">Items <span className="text-black/60">({itemCount})</span></h4>
              <p className="text-[11px] font-semibold text-black/70">Tick products and set quantities. GST is per item (from the product; change it here if needed).</p>
            </div>
            <button type="button" onClick={() => setRows((rs) => [...rs, toRow({ name: "", quantity: 1, rate: 0, gst_rate: defaultTax.gst_rate, tax_mode: defaultTax.tax_mode, price_type: saleType })])}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[#2F6FED]/50 bg-white px-3 text-[10px] font-black uppercase tracking-wider text-[#001F73] hover:bg-[#E6EEFD] cursor-pointer">
              <Plus className="h-3.5 w-3.5" /> Custom item
            </button>
          </div>
          <div className="mt-2">
            <CatalogPicker
              embedded
              entries={pickerEntries}
              categories={categories}
              limitToStock={false}
              selection={selection}
              onSelectionChange={onPick}
              lineExtra={lineExtra}
            />
          </div>
          {otherRows.length > 0 && (
          <>
          <p className="mt-3 text-[10px] font-black uppercase tracking-[0.15em] text-black">Custom items</p>
          <div className="mt-1.5 overflow-x-auto rounded-xl border border-black/10">
            <table className="w-full md:min-w-[700px] table-fixed text-left text-xs max-md:block">
              <thead className="max-md:hidden">
                <tr className="bg-[#F3F7FF] text-[9px] font-black uppercase tracking-wider text-black">
                  <th className="w-[32%] px-3 py-2">Item</th>
                  <th className="w-[15%] px-2 py-2">Qty</th>
                  <th className="w-[10%] px-2 py-2">Unit</th>
                  <th className="w-[13%] px-2 py-2 text-right">Rate ₹</th>
                  <th className="w-[12%] px-2 py-2 text-center">GST</th>
                  <th className="w-[13%] px-2 py-2 text-right">Amount</th>
                  <th className="w-[5%] px-2 py-2" />
                </tr>
              </thead>
              <tbody className="max-md:block divide-y divide-black/5">
                {otherRows.map((r) => {
                  const q = Number(r.qtyText) || 0;
                  const rate = Number(r.rateText) || 0;
                  return (
                    <tr key={r.key} className="align-middle max-md:grid max-md:grid-cols-2 max-md:gap-3 max-md:p-3">
                      <td className="px-3 py-2 max-md:col-span-2 max-md:p-0">
                        <div className="flex items-center gap-2">
                          {r.image_url && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={r.image_url} alt="" className="h-8 w-8 shrink-0 rounded-md border border-black/10 object-cover" />
                          )}
                          <div className="min-w-0 flex-1">
                            <input className={cell} value={r.name} placeholder="Item name" aria-label="Item name" onChange={(e) => patchRow(r.key, { name: e.target.value })} />
                          </div>
                        </div>
                      </td>
                      <td className="px-2 py-2 max-md:p-0">
                        <span className="mb-1 block text-[9px] font-black uppercase tracking-wider text-black md:hidden">Qty</span>
                        {isWeighed(r) ? (
                          <input className={`${cell} text-center`} type="number" min="0" step="any" value={r.qtyText}
                            aria-label={`Quantity of ${r.name || "item"}`} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => patchRow(r.key, { qtyText: e.target.value })} />
                        ) : (
                          // Same [−] qty [+] counter as Billing → Catalog (no stock cap: a quotation takes no stock)
                          <QtyCounter
                            value={Math.max(1, Math.round(Number(r.qtyText) || 1))}
                            max={null}
                            label={`Quantity of ${r.name || "item"}`}
                            onChange={(n) => patchRow(r.key, { qtyText: String(n) })}
                          />
                        )}
                      </td>
                      <td className="px-2 py-2 max-md:p-0">
                        <span className="mb-1 block text-[9px] font-black uppercase tracking-wider text-black md:hidden">Unit</span>
                        {r.stock_item_id ? (
                          <span className="flex h-9 items-center text-xs font-bold text-black/80">{unitText(r)}</span>
                        ) : (
                          <input className={cell} value={r.unit || ""} placeholder="pcs" aria-label="Unit" onChange={(e) => patchRow(r.key, { unit: e.target.value })} />
                        )}
                      </td>
                      <td className="px-2 py-2 max-md:p-0">
                        <span className="mb-1 block text-[9px] font-black uppercase tracking-wider text-black md:hidden">Rate ₹</span>
                        <input className={`${cell} text-right`} type="number" min="0" step="any" value={r.rateText} aria-label={`Rate of ${r.name || "item"}`}
                          onWheel={(e) => e.currentTarget.blur()} onChange={(e) => patchRow(r.key, { rateText: e.target.value, rateEdited: true })} />
                      </td>
                      <td className="px-2 py-2 max-md:p-0">
                        <span className="mb-1 block text-[9px] font-black uppercase tracking-wider text-black md:hidden">GST</span>
                        <LineGstControl
                          idPrefix={`qc-${r.key}`}
                          rate={r.gst_rate ?? defaultTax.gst_rate}
                          mode={r.tax_mode ?? defaultTax.tax_mode}
                          onChange={(t) => patchRow(r.key, t)}
                        />
                      </td>
                      <td className="px-2 py-2 text-right max-md:p-0 max-md:text-left">
                        <span className="mb-1 block text-[9px] font-black uppercase tracking-wider text-black md:hidden">Amount</span>
                        <span className="flex h-9 items-center justify-end max-md:justify-start font-mono text-xs font-black text-black">{money(q * rate)}</span>
                      </td>
                      <td className="px-2 py-2 text-right max-md:flex max-md:items-end max-md:justify-end max-md:p-0">
                        <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={`Remove ${r.name || "item"}`}
                          className="flex h-9 w-8 items-center justify-center rounded-md text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
          )}

          {/* Discount, coupon, delivery, notes + GST and totals */}
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_300px]">
            <div className="space-y-3">
              {/* Discount and delivery hold short amounts; the coupon gets the room its list and Apply button need. */}
              <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[140px_90px_minmax(0,1fr)]">
                <div>
                  <label className={label}>Discount</label>
                  <div className="flex gap-1.5">
                    <select className={`${box.replace("h-10", "h-9")} w-16 cursor-pointer px-2`} value={form.discount_type} onChange={(e) => set("discount_type", e.target.value as "FIXED" | "PERCENT")} aria-label="Discount type">
                      <option value="FIXED">₹</option>
                      <option value="PERCENT">%</option>
                    </select>
                    <input className={`${box.replace("h-10", "h-9")} text-right`} type="number" min="0" step="any" value={form.discount_value || ""} placeholder="0"
                      onWheel={(e) => e.currentTarget.blur()} onChange={(e) => set("discount_value", Math.max(0, Number(e.target.value) || 0))} aria-label="Discount" />
                  </div>
                </div>
                <div>
                  <label className={label} htmlFor="quote-delivery">Delivery (₹)</label>
                  <input id="quote-delivery" className={`${box.replace("h-10", "h-9")} text-right`} type="number" min="0" step="any" value={form.delivery_charge || ""} placeholder="0"
                    onWheel={(e) => e.currentTarget.blur()} onChange={(e) => set("delivery_charge", Math.max(0, Number(e.target.value) || 0))} />
                </div>
                <div className="col-span-2 min-w-0 sm:col-span-1">
                  {/* Coupon: carried over from Billing, can be changed or removed here. Never counted as used until invoiced. */}
                  <label className={label}>Coupon</label>
                  <CouponSelect
                    heightClass="h-9"
                    subtotal={totals.subtotal}
                    phone={form.phone}
                    applied={form.coupon_code ? { code: form.coupon_code, percentage: Number(form.coupon_percentage) || 0, discount: totals.couponDiscount } : null}
                    onApply={async (code) => {
                      const res = await checkCoupon(code, totals.subtotal, form.phone);
                      if (!res?.data) return res?.error || "This coupon cannot be used.";
                      setForm((f) => ({ ...f, coupon_code: res.data!.code, coupon_percentage: res.data!.percentage }));
                      return null;
                    }}
                    onRemove={() => setForm((f) => ({ ...f, coupon_code: null, coupon_percentage: 0 }))}
                  />
                </div>
              </div>
              <div>
                <label className={label}>Notes (optional)</label>
                <textarea className={`${box} h-16 resize-y py-2`} value={form.notes || ""} maxLength={2000}
                  placeholder="Delivery time, packing, anything the customer should know" onChange={(e) => set("notes", e.target.value)} />
              </div>
            </div>
            <div className="h-fit space-y-2 rounded-xl border border-black/10 bg-white p-3 text-xs">
              <div className="flex justify-between"><span className="font-semibold text-black/80">Subtotal ({itemCount} item{itemCount === 1 ? "" : "s"})</span><span className="font-mono font-bold">{money(totals.subtotal)}</span></div>
              {totals.manualDiscount > 0 && <div className="flex justify-between"><span className="font-semibold text-black/80">Discount</span><span className="font-mono font-bold">-{money(totals.manualDiscount)}</span></div>}
              {form.coupon_code && totals.couponDiscount > 0 && (
                <div className="flex justify-between"><span className="font-semibold text-[#001F73]">Coupon {form.coupon_code} ({Number(form.coupon_percentage) || 0}%)</span><span className="font-mono font-bold text-[#001F73]">-{money(totals.couponDiscount)}</span></div>
              )}
              <GstSummary breakdown={totals.gstBreakdown} compact />
              {totals.deliveryFee > 0 && <div className="flex justify-between"><span className="font-semibold text-black/80">Delivery</span><span className="font-mono font-bold">{money(totals.deliveryFee)}</span></div>}
            </div>
          </div>
        </div>

        {/* Footer: always visible */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-black/10 bg-[#F3F7FF] px-4 py-2.5 sm:px-5">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-wider text-black/70">Total</p>
            <p className="font-mono text-lg font-black text-[#002A9A] leading-tight">{money(totals.grandTotal)}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="inline-flex h-10 items-center rounded-lg border border-black/15 bg-white px-3 max-sm:px-2.5 max-sm:tracking-normal text-xs font-black uppercase tracking-wider text-black hover:bg-black/5 cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#002A9A] px-4 max-sm:px-2.5 whitespace-nowrap max-sm:text-[11px] max-sm:tracking-normal text-xs font-black uppercase tracking-wider text-white hover:bg-[#001F73] disabled:opacity-60 cursor-pointer"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              {isEdit ? "Save changes" : <L lang={lang} k="createQuotation">Create quotation</L>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
