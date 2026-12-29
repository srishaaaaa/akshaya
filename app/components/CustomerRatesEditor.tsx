"use client";

import React, { useMemo, useState } from "react";
import { Loader2, Plus, Search, Trash2, X } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  deleteCustomerRate,
  saveCustomerRate,
  type CustomerRate,
  type SaleChannel,
} from "@/app/pos/customerRateActions";

export type RateProduct = { id: string; name: string; price: number; /** Category name, for grouping the product lists. */ category?: string };

/** Products grouped by category (A–Z), items A–Z inside each: for <optgroup> lists. */
export function groupRateProducts(products: RateProduct[]): [string, RateProduct[]][] {
  const groups = new Map<string, RateProduct[]>();
  for (const p of products) {
    const cat = (p.category || "").trim() || "Other";
    groups.set(cat, [...(groups.get(cat) || []), p]);
  }
  return [...groups.entries()]
    .sort((a, b) => (a[0] === "Other" ? 1 : b[0] === "Other" ? -1 : a[0].localeCompare(b[0])))
    .map(([cat, list]) => [cat, [...list].sort((a, b) => a.name.localeCompare(b.name))]);
}
export type RateCustomer = {
  phone: string;
  name: string;
  bills?: number;
  billed?: number;
  lastAt?: string;
  /** What this customer bought per product id: total kg and the last rate paid. */
  products?: Record<string, { kg: number; lastRate: number; lastAt: string }>;
};
const fmtDate = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

const phoneKey = (phone: string) => (phone || "").replace(/\D/g, "").slice(-10);
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Customer-wise special rates.
 * Give `productId` to manage every customer's rate for one product (Inventory),
 * or `customer` to manage one customer's rates across products (Customers).
 */
export default function CustomerRatesEditor({
  channel,
  products,
  rates,
  onRatesChange,
  productId,
  customer,
  customers = [],
}: {
  channel: SaleChannel;
  products: RateProduct[];
  rates: CustomerRate[];
  onRatesChange: (next: CustomerRate[]) => void;
  productId?: string;
  customer?: RateCustomer;
  customers?: RateCustomer[];
}) {
  const [phone, setPhone] = useState(customer?.phone ? phoneKey(customer.phone) : "");
  const [name, setName] = useState(customer?.name || "");
  const [pickedProduct, setPickedProduct] = useState(productId || "");
  const [rate, setRate] = useState("");
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  // Customer finder (Inventory): search and filter known customers, tap one to fill the form.
  const [finderQuery, setFinderQuery] = useState("");
  const [finderFilter, setFinderFilter] = useState<"all" | "bought" | "norate" | "hasrate">("all");
  const [finderSort, setFinderSort] = useState<"recent" | "kg" | "billed" | "name">("recent");
  // Saved rates list
  const [rateQuery, setRateQuery] = useState("");
  const [rateSort, setRateSort] = useState<"name" | "low" | "high" | "recent">("name");

  const productName = (id: string) => products.find((p) => p.id === id)?.name || "Removed product";
  const listPrice = (id: string) => products.find((p) => p.id === id)?.price ?? 0;

  const shown = useMemo(
    () =>
      rates.filter(
        (r) =>
          r.sale_channel === channel &&
          (productId ? r.product_id === productId : true) &&
          (customer ? r.phone === phoneKey(customer.phone) : true),
      ),
    [rates, channel, productId, customer],
  );

  const ratedPhones = useMemo(() => new Set(shown.map((r) => r.phone)), [shown]);
  const finderList = useMemo(() => {
    if (customer) return [];
    const q = finderQuery.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    const pid = productId || pickedProduct;
    const rows = customers.filter((c) => {
      const key = phoneKey(c.phone);
      if (finderFilter === "bought" && !(pid && c.products?.[pid]?.kg)) return false;
      if (finderFilter === "norate" && ratedPhones.has(key)) return false;
      if (finderFilter === "hasrate" && !ratedPhones.has(key)) return false;
      if (!q) return true;
      return (c.name || "").toLowerCase().includes(q) || (digits.length > 0 && key.includes(digits));
    });
    const kgOf = (c: RateCustomer) => (pid ? c.products?.[pid]?.kg || 0 : 0);
    if (finderSort === "kg") rows.sort((a, b) => kgOf(b) - kgOf(a));
    else if (finderSort === "billed") rows.sort((a, b) => (b.billed || 0) - (a.billed || 0));
    else if (finderSort === "name") rows.sort((a, b) => (a.name || a.phone).localeCompare(b.name || b.phone));
    else rows.sort((a, b) => ((a.lastAt || "") < (b.lastAt || "") ? 1 : -1));
    return rows;
  }, [customer, customers, finderQuery, finderFilter, finderSort, productId, pickedProduct, ratedPhones]);

  const shownSorted = useMemo(() => {
    const q = rateQuery.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    const rows = shown.filter(
      (r) =>
        !q ||
        (r.customer_name || "").toLowerCase().includes(q) ||
        (digits.length > 0 && r.phone.includes(digits)) ||
        productName(r.product_id).toLowerCase().includes(q),
    );
    if (rateSort === "low") rows.sort((a, b) => a.rate - b.rate);
    else if (rateSort === "high") rows.sort((a, b) => b.rate - a.rate);
    else if (rateSort === "recent") rows.sort((a, b) => (String(a.updated_at || "") < String(b.updated_at || "") ? 1 : -1));
    else rows.sort((a, b) => (customer ? productName(a.product_id).localeCompare(productName(b.product_id)) : (a.customer_name || a.phone).localeCompare(b.customer_name || b.phone)));
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, rateQuery, rateSort, customer, products]);

  const pickCustomer = (c: RateCustomer) => {
    const key = phoneKey(c.phone);
    setPhone(key);
    setName(c.name || "");
    const existing = shown.find((r) => r.phone === key && r.product_id === (productId || pickedProduct));
    if (existing) setRate(String(existing.rate));
  };

  const handleSave = async () => {
    const targetPhone = customer ? phoneKey(customer.phone) : phoneKey(phone);
    const targetProduct = productId || pickedProduct;
    setSaving(true);
    try {
      const res = await saveCustomerRate({
        saleChannel: channel,
        phone: targetPhone,
        customerName: customer?.name || name,
        productId: targetProduct,
        rate: Number(rate),
      });
      if (!res.success || !res.rate) {
        toast.error(res.error || "Could not save the rate");
        return;
      }
      const saved = res.rate;
      onRatesChange([saved, ...rates.filter((r) => r.id !== saved.id && !(r.sale_channel === saved.sale_channel && r.phone === saved.phone && r.product_id === saved.product_id))]);
      toast.success("Customer rate saved");
      setRate("");
      if (!customer) {
        setPhone("");
        setName("");
      }
      if (!productId) setPickedProduct("");
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (id: string) => {
    setRemovingId(id);
    try {
      const res = await deleteCustomerRate(id);
      if (!res.success) {
        toast.error(res.error || "Could not remove the rate");
        return;
      }
      onRatesChange(rates.filter((r) => r.id !== id));
    } finally {
      setRemovingId(null);
    }
  };

  const FINDER_LIMIT = 50;
  // Beside the rate box: the list rate of the picked item and how far the customer rate is from it.
  const formPid = productId || pickedProduct;
  const formBase = formPid ? listPrice(formPid) : 0;
  const formRate = Number(rate) || 0;
  const formHint = !formPid
    ? "Pick an item to see its list rate."
    : formRate > 0 && formBase > 0 && formRate !== formBase
      ? `List rate ${inr(formBase)}/kg · customer pays ${inr(Math.abs(formBase - formRate))} ${formRate < formBase ? "less" : "more"} per kg`
      : `List rate ${inr(formBase)}/kg`;
  const categoryOf = (id: string) => (products.find((x) => x.id === id)?.category || "").trim();
  const input =
    "h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-xs font-semibold text-black outline-none focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/20";

  return (
    <div className="space-y-3">
      {/* Find a customer */}
      {!customer && customers.length > 0 && (
        <div className="rounded-xl border border-black/10 bg-[#F7F9FE] p-3 space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/40" />
              <input
                className={`${input} pl-8`}
                placeholder={`Find customer by name or mobile (${customers.length})`}
                value={finderQuery}
                onChange={(e) => setFinderQuery(e.target.value)}
              />
            </div>
            <select className={`${input} sm:w-44`} value={finderSort} onChange={(e) => setFinderSort(e.target.value as typeof finderSort)}>
              <option value="recent">Sort: Recent buyers</option>
              <option value="kg">Sort: Most kg of this product</option>
              <option value="billed">Sort: Highest billed</option>
              <option value="name">Sort: Name A–Z</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ["all", "All"],
              ["bought", "Bought this product"],
              ["norate", "No special rate yet"],
              ["hasrate", "Has special rate"],
            ] as const).map(([k, t]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFinderFilter(k)}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-black cursor-pointer ${finderFilter === k ? "border-[#002A9A] bg-[#002A9A] text-white" : "border-black/10 bg-white text-black/60 hover:bg-black/5"}`}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="max-h-44 overflow-y-auto rounded-lg border border-black/10 bg-white divide-y divide-black/5">
            {finderList.length === 0 ? (
              <p className="px-3 py-3 text-center text-[11px] font-semibold text-black/45">No customers match. Type a new mobile number below.</p>
            ) : (
              finderList.slice(0, FINDER_LIMIT).map((c) => {
                const key = phoneKey(c.phone);
                const pid = productId || pickedProduct;
                const bought = pid ? c.products?.[pid] : undefined;
                const has = shown.find((r) => r.phone === key && (!pid || r.product_id === pid));
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => pickCustomer(c)}
                    className={`flex w-full items-center gap-3 px-3 py-2 text-left text-xs hover:bg-[#EEF4FF] cursor-pointer ${phone === key ? "bg-[#E6EEFD]" : ""}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-bold text-black">{c.name || "Unnamed customer"}</div>
                      <div className="text-[10px] font-semibold text-black/50">
                        +91 {key}
                        {c.bills ? ` · ${c.bills} bill${c.bills === 1 ? "" : "s"}` : ""}
                        {c.lastAt ? ` · last ${fmtDate(c.lastAt)}` : ""}
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-[10px] font-semibold text-black/55">
                      {bought ? (
                        <>
                          <div className="font-bold text-black">{Math.round(bought.kg * 1000) / 1000} kg bought</div>
                          <div>last paid {inr(bought.lastRate)}/kg</div>
                        </>
                      ) : pid ? (
                        <div>Not bought yet</div>
                      ) : null}
                      {has && <div className="font-black text-[#002A9A]">Rate {inr(has.rate)}/kg</div>}
                    </div>
                  </button>
                );
              })
            )}
          </div>
          {finderList.length > FINDER_LIMIT && (
            <p className="text-[10px] font-semibold text-black/50">
              Showing {FINDER_LIMIT} of {finderList.length} customers. Type a name or number to find the rest.
            </p>
          )}
        </div>
      )}

      {/* Add / change a rate */}
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-12">
        {!customer && (
          <>
            <label className="block lg:col-span-3">
              <span className="mb-1 block whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-black/60">Customer mobile</span>
              <input
                className={input}
                inputMode="numeric"
                maxLength={10}
                list="customer-rate-phones"
                placeholder="10-digit number"
                value={phone}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "").slice(0, 10);
                  setPhone(v);
                  const known = customers.find((c) => phoneKey(c.phone) === v);
                  if (known && !name) setName(known.name);
                }}
              />
              <datalist id="customer-rate-phones">
                {customers.map((c) => (
                  <option key={c.phone} value={phoneKey(c.phone)}>
                    {c.name}
                  </option>
                ))}
              </datalist>
            </label>
            <label className="block lg:col-span-3">
              <span className="mb-1 block whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-black/60">Customer name</span>
              <input className={input} placeholder="Optional" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          </>
        )}
        {!productId && (
          <label className="block sm:col-span-2 lg:col-span-6">
            <span className="mb-1 block whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-black/60">Product</span>
            <select className={input} value={pickedProduct} onChange={(e) => setPickedProduct(e.target.value)}>
              <option value="">Select a product…</option>
              {groupRateProducts(products).map(([cat, list]) => (
                <optgroup key={cat} label={cat}>
                  {list.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {inr(p.price)}/kg
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        <label className={`block ${customer ? "lg:col-span-3" : "lg:col-span-4"}`}>
          <span className="mb-1 block whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-black/60">Customer rate / kg (₹)</span>
          <input
            className={input}
            type="number"
            min="0"
            step="0.01"
            placeholder={productId || pickedProduct ? String(listPrice(productId || pickedProduct)) : "0.00"}
            value={rate}
            onWheel={(e) => e.currentTarget.blur()}
            onChange={(e) => setRate(e.target.value)}
          />
        </label>
        {!customer && (
          <div className="flex h-10 items-center rounded-lg border border-dashed border-black/15 bg-black/[0.02] px-3 text-[11px] font-semibold text-black/55 lg:col-span-5">
            {formHint}
          </div>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="h-10 w-full rounded-lg bg-[#1D4ED8] px-5 text-[11px] lg:col-span-3 font-black uppercase tracking-wider text-white hover:bg-[#1E3A8A] disabled:opacity-60 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Save rate
        </button>
      </div>

      {/* Existing rates */}
      {shown.length > 0 && (
        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/40" />
            <input
              className={`${input} pl-8`}
              placeholder={`Search ${shown.length} saved rate${shown.length === 1 ? "" : "s"}`}
              value={rateQuery}
              onChange={(e) => setRateQuery(e.target.value)}
            />
            {rateQuery && (
              <button type="button" onClick={() => setRateQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-black/40 hover:text-black cursor-pointer" aria-label="Clear search">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <select className={`${input} sm:w-44`} value={rateSort} onChange={(e) => setRateSort(e.target.value as typeof rateSort)}>
            <option value="name">Sort: {customer ? "Product" : "Customer"} A–Z</option>
            <option value="low">Sort: Lowest rate</option>
            <option value="high">Sort: Highest rate</option>
            <option value="recent">Sort: Recently changed</option>
          </select>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-black/15 px-3 py-4 text-center text-xs font-semibold text-black/50">
          No special customer rates yet.
        </p>
      ) : (
        <div className="max-h-64 overflow-y-auto divide-y divide-black/5 rounded-lg border border-black/10">
          {shownSorted.length === 0 && <p className="px-3 py-3 text-center text-xs font-semibold text-black/45">No saved rates match.</p>}
          {shownSorted.length > 0 && (
            <div className={`sticky top-0 z-10 hidden items-center gap-3 border-b border-black/10 bg-[#F7F9FE] px-3 py-2 text-[9px] font-black uppercase tracking-wider text-black/55 sm:grid ${customer ? "sm:grid-cols-[minmax(0,1fr)_120px_36px]" : "sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_120px_36px]"}`}>
              {!customer && <span>Customer</span>}
              <span>Item</span>
              <span className="text-right">Special rate</span>
              <span />
            </div>
          )}
          {shownSorted.map((r) => {
            const base = listPrice(r.product_id);
            const cat = categoryOf(r.product_id);
            return (
              <div
                key={r.id}
                className={`grid grid-cols-[minmax(0,1fr)_auto_36px] items-center gap-3 px-3 py-2.5 text-xs hover:bg-[#F7F9FE] ${customer ? "sm:grid-cols-[minmax(0,1fr)_120px_36px]" : "sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_120px_36px]"}`}
              >
                {!customer && (
                  <div className="min-w-0 max-sm:col-span-3">
                    <div className="truncate font-bold text-black">{r.customer_name || "Unnamed customer"}</div>
                    <div className="text-[10px] font-semibold text-black/50">+91 {r.phone}</div>
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate font-bold text-black">{productName(r.product_id)}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-black/50">
                    {cat && <span className="rounded-full bg-[#E6EEFD] px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#1E3A8A]">{cat}</span>}
                    <span>List {inr(base)}/kg</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-black text-[#002A9A] tabular-nums">{inr(r.rate)}/kg</div>
                  {base > 0 && base !== r.rate && (
                    <div className={`text-[10px] font-bold ${r.rate < base ? "text-emerald-700" : "text-rose-700"}`}>
                      {r.rate < base ? "−" : "+"}
                      {inr(Math.abs(base - r.rate))} vs list
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  title="Remove this rate"
                  disabled={removingId === r.id}
                  onClick={() => void handleRemove(r.id)}
                  className="justify-self-end rounded-md border border-black/10 p-1.5 text-black/60 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                >
                  {removingId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
