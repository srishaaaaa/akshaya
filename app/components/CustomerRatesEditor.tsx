"use client";

import React, { useMemo, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  deleteCustomerRate,
  saveCustomerRate,
  type CustomerRate,
  type SaleChannel,
} from "@/app/pos/customerRateActions";

export type RateProduct = { id: string; name: string; price: number };
export type RateCustomer = { phone: string; name: string };

const phoneKey = (phone: string) => (phone || "").replace(/\D/g, "").slice(-10);
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Customer-wise rates for one counter (Retail or Wholesale).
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

  const input =
    "w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-xs font-semibold text-black outline-none focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/20";

  return (
    <div className="space-y-3">
      {/* Add / change a rate */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
        {!customer && (
          <>
            <label className="block">
              <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-black/60">Customer mobile</span>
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
            <label className="block">
              <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-black/60">Customer name</span>
              <input className={input} placeholder="Optional" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          </>
        )}
        {!productId && (
          <label className="block col-span-2">
            <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-black/60">Product</span>
            <select className={input} value={pickedProduct} onChange={(e) => setPickedProduct(e.target.value)}>
              <option value="">Select a product…</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({inr(p.price)}/kg)
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-black/60">Customer rate / kg (₹)</span>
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
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="h-[34px] rounded-lg bg-[#1D4ED8] px-3 text-[11px] font-black uppercase tracking-wider text-white hover:bg-[#1E3A8A] disabled:opacity-60 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Save rate
        </button>
      </div>

      {/* Existing rates */}
      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-black/15 px-3 py-4 text-center text-xs font-semibold text-black/50">
          No customer-wise rates yet on the {channel === "wholesale" ? "Wholesale" : "Retail"} counter.
        </p>
      ) : (
        <div className="divide-y divide-black/5 rounded-lg border border-black/10">
          {shown.map((r) => {
            const base = listPrice(r.product_id);
            return (
              <div key={r.id} className="flex items-center gap-3 px-3 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-black truncate">
                    {customer ? productName(r.product_id) : r.customer_name || r.phone}
                  </div>
                  <div className="text-[10px] font-semibold text-black/50">
                    {customer ? `List rate ${inr(base)}/kg` : `+91 ${r.phone}`}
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
                  className="rounded-md border border-black/10 p-1.5 text-black/60 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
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
