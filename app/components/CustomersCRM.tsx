"use client";

import React, { useMemo, useState } from "react";
import { ArrowLeft, Eye, IndianRupee, Phone, Receipt, Search, Tag, Users, Wallet } from "lucide-react";
import CustomerRatesEditor, { type RateProduct } from "./CustomerRatesEditor";
import type { CustomerRate, SaleChannel } from "@/app/pos/customerRateActions";
import { getOrderTotals } from "@/lib/orderTotals";

const phoneKey = (phone: string) => (phone || "").replace(/\D/g, "").slice(-10);
const inr = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

type Bill = {
  id: string;
  invoice: string;
  date: string;
  total: number;
  balance: number;
  kg: number;
  status: "Paid" | "Credit due" | "Advance" | "Cancelled";
};

type Customer = {
  phone: string;
  name: string;
  address: string;
  partyGst: string;
  bills: Bill[];
  billed: number;
  outstanding: number;
  kg: number;
  lastAt: string;
  firstAt: string;
};

const isOpenCredit = (o: any) =>
  Boolean(o.is_credit || String(o.payment_mode || o.paymentMode || "").toUpperCase() === "CREDIT") &&
  o.credit_status !== "paid" &&
  String(o.status || "").toUpperCase() !== "COMPLETED";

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
  const [sortBy, setSortBy] = useState<"recent" | "billed" | "outstanding" | "name">("recent");
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);

  const customers = useMemo<Customer[]>(() => {
    const map = new Map<string, Customer>();
    const touch = (raw: any, bill: Bill | null) => {
      const phone = phoneKey(raw.customerPhone || raw.customer_phone || raw.phone || "");
      if (phone.length !== 10) return;
      const at = String(raw.createdAt || raw.created_at || raw.bill_date || "");
      let c = map.get(phone);
      if (!c) {
        c = { phone, name: "", address: "", partyGst: "", bills: [], billed: 0, outstanding: 0, kg: 0, lastAt: at, firstAt: at };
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
      if (bill) {
        c.bills.push(bill);
        if (bill.status !== "Cancelled") {
          c.billed += bill.total;
          c.kg += bill.kg;
        }
        c.outstanding += bill.balance;
      }
    };

    const finalizedAdvances = new Set<string>();
    for (const o of orders) {
      // Deposit (DEP-) rows are shown from the advance list below.
      const inv = String(o.invoice_no || o.invoiceNo || o.id || "");
      if (o.is_advance || /^DEP-/i.test(inv)) continue;
      if (o.reference_number) finalizedAdvances.add(String(o.reference_number));
      const totals = getOrderTotals(o);
      const open = isOpenCredit(o);
      const kg = (o.items || []).reduce((n: number, it: any) => n + (Number(it.qty ?? it.quantity) || 0), 0);
      touch(o, {
        id: String(o.id),
        invoice: inv,
        date: String(o.createdAt || o.created_at || ""),
        total: totals.grandTotal,
        balance: open ? totals.balance : 0,
        kg,
        status: open ? "Credit due" : "Paid",
      });
    }
    for (const a of advanceOrders) {
      const status = String(a.status || "").toUpperCase();
      if (status === "COMPLETED" || finalizedAdvances.has(String(a.id))) continue;
      const totals = getOrderTotals(a);
      const kg = (a.items || []).reduce((n: number, it: any) => n + (Number(it.quantity ?? it.qty) || 0), 0);
      touch(a, {
        id: String(a.id),
        invoice: String(a.id),
        date: String(a.created_at || ""),
        total: totals.grandTotal,
        balance: status === "CANCELLED" ? 0 : totals.balance,
        kg,
        status: status === "CANCELLED" ? "Cancelled" : "Advance",
      });
    }
    // Customers who only have a special rate still belong in the book.
    for (const r of rates) {
      if (r.sale_channel !== channel) continue;
      const c = map.get(r.phone);
      if (c) {
        if (!c.name && r.customer_name) c.name = r.customer_name;
      } else {
        map.set(r.phone, { phone: r.phone, name: r.customer_name || "", address: "", partyGst: "", bills: [], billed: 0, outstanding: 0, kg: 0, lastAt: "", firstAt: "" });
      }
    }
    for (const c of map.values()) c.bills.sort((a, b) => (a.date < b.date ? 1 : -1));
    return [...map.values()];
  }, [orders, advanceOrders, rates, channel]);

  const rateCount = (phone: string) => rates.filter((r) => r.sale_channel === channel && r.phone === phone).length;

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = customers.filter(
      (c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q.replace(/\D/g, "") || "~") || c.partyGst.toLowerCase().includes(q),
    );
    const sorted = [...filtered];
    if (sortBy === "billed") sorted.sort((a, b) => b.billed - a.billed);
    else if (sortBy === "outstanding") sorted.sort((a, b) => b.outstanding - a.outstanding);
    else if (sortBy === "name") sorted.sort((a, b) => (a.name || a.phone).localeCompare(b.name || b.phone));
    else sorted.sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
    return sorted;
  }, [customers, query, sortBy]);

  const totals = useMemo(
    () => ({
      count: customers.length,
      billed: customers.reduce((n, c) => n + c.billed, 0),
      outstanding: customers.reduce((n, c) => n + c.outstanding, 0),
      withRates: new Set(rates.filter((r) => r.sale_channel === channel).map((r) => r.phone)).size,
    }),
    [customers, rates, channel],
  );

  const label = channel === "wholesale" ? "Wholesale" : "Retail";
  const selected = selectedPhone ? customers.find((c) => c.phone === selectedPhone) || null : null;

  const tile = (Icon: React.ElementType, title: string, value: string) => (
    <div className="rounded-xl border border-black/10 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-black/55">
        <Icon className="h-3.5 w-3.5 text-shop" />
        {title}
      </div>
      <div className="mt-1 text-xl font-black text-black tabular-nums">{value}</div>
    </div>
  );

  if (selected) {
    const paidBills = selected.bills.filter((b) => b.status !== "Cancelled");
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setSelectedPhone(null)}
          className="flex items-center gap-1.5 text-xs font-bold text-shop hover:underline cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" /> All {label.toLowerCase()} customers
        </button>

        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-xl font-black text-black truncate">{selected.name || "Unnamed customer"}</h3>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-black/60">
              <span className="flex items-center gap-1">
                <Phone className="h-3.5 w-3.5" /> +91 {selected.phone}
              </span>
              {selected.partyGst && <span>GST: {selected.partyGst}</span>}
              {selected.firstAt && <span>Customer since {fmtDate(selected.firstAt)}</span>}
            </div>
            {selected.address && <p className="mt-1 text-xs text-black/60">{selected.address}</p>}
          </div>
          <div className="flex gap-2 shrink-0">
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
              onClick={() => onNewBill({ name: selected.name, phone: selected.phone, address: selected.address, partyGst: selected.partyGst })}
              className="rounded-lg bg-[#1D4ED8] px-3 py-2 text-[11px] font-black uppercase tracking-wider text-white hover:bg-[#1E3A8A] cursor-pointer"
            >
              New {label} bill
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {tile(Receipt, "Bills", String(paidBills.length))}
          {tile(IndianRupee, "Total billed", inr(selected.billed))}
          {tile(Wallet, "Outstanding", inr(selected.outstanding))}
          {tile(Tag, "Kg bought", selected.kg.toLocaleString("en-IN", { maximumFractionDigits: 3 }))}
        </div>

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

        <section className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
          <h4 className="px-5 pt-5 pb-3 text-sm font-black text-black">Bill history</h4>
          {selected.bills.length === 0 ? (
            <p className="px-5 pb-5 text-xs font-semibold text-black/50">No bills yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-y border-black/10 bg-black/[0.02] text-left text-[10px] font-black uppercase tracking-wider text-black/60">
                    <th className="px-5 py-2">Bill No.</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2 text-right">Kg</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    <th className="px-3 py-2 text-right">Balance</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-5 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5">
                  {selected.bills.map((b) => (
                    <tr key={`${b.id}-${b.invoice}`}>
                      <td className="px-5 py-2 font-mono font-bold">{b.invoice}</td>
                      <td className="px-3 py-2">{fmtDate(b.date)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.kg.toLocaleString("en-IN", { maximumFractionDigits: 3 })}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{inr(b.total)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${b.balance > 0 ? "font-bold text-rose-700" : "text-black/40"}`}>
                        {b.balance > 0 ? inr(b.balance) : "—"}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                            b.status === "Paid"
                              ? "bg-emerald-50 text-emerald-700"
                              : b.status === "Credit due"
                                ? "bg-rose-50 text-rose-700"
                                : b.status === "Advance"
                                  ? "bg-amber-50 text-amber-800"
                                  : "bg-black/5 text-black/50"
                          }`}
                        >
                          {b.status}
                        </span>
                      </td>
                      <td className="px-5 py-2 text-right">
                        {b.status !== "Advance" && b.status !== "Cancelled" && (
                          <button
                            type="button"
                            title="View bill"
                            onClick={() => onViewInvoice(b.invoice || b.id)}
                            className="rounded-md border border-black/10 p-1.5 hover:bg-black/5 cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tile(Users, `${label} customers`, String(totals.count))}
        {tile(IndianRupee, "Total billed", inr(totals.billed))}
        {tile(Wallet, "Outstanding", inr(totals.outstanding))}
        {tile(Tag, "With special rates", String(totals.withRates))}
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-black/40" />
          <input
            className="w-full rounded-xl border border-black/10 bg-white py-2.5 pl-9 pr-3 text-sm font-semibold outline-none focus:border-[#2F6FED]"
            placeholder="Search name, mobile or GST no."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-bold outline-none focus:border-[#2F6FED]"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
        >
          <option value="recent">Most recent</option>
          <option value="billed">Highest billed</option>
          <option value="outstanding">Highest outstanding</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>

      <div className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
        {list.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm font-semibold text-black/50">
            {customers.length === 0
              ? `No ${label.toLowerCase()} customers yet. They appear here after their first ${label.toLowerCase()} bill.`
              : "No customers match your search."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-black/10 bg-black/[0.02] text-left text-[10px] font-black uppercase tracking-wider text-black/60">
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-3 py-3 text-right">Bills</th>
                  <th className="px-3 py-3 text-right">Total billed</th>
                  <th className="px-3 py-3 text-right">Outstanding</th>
                  <th className="px-3 py-3 text-right">Special rates</th>
                  <th className="px-5 py-3">Last bill</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {list.map((c) => (
                  <tr key={c.phone} onClick={() => setSelectedPhone(c.phone)} className="cursor-pointer hover:bg-[#F7F9FE]">
                    <td className="px-5 py-3">
                      <div className="font-bold text-black">{c.name || "Unnamed customer"}</div>
                      <div className="text-[10px] font-semibold text-black/50">
                        +91 {c.phone}
                        {c.partyGst ? ` · GST ${c.partyGst}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.bills.filter((b) => b.status !== "Cancelled").length}</td>
                    <td className="px-3 py-3 text-right font-bold tabular-nums">{inr(c.billed)}</td>
                    <td className={`px-3 py-3 text-right tabular-nums ${c.outstanding > 0 ? "font-bold text-rose-700" : "text-black/40"}`}>
                      {c.outstanding > 0 ? inr(c.outstanding) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{rateCount(c.phone) || "—"}</td>
                    <td className="px-5 py-3">{fmtDate(c.lastAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
