"use client";

import DateParts from "@/app/components/DateParts";
import { todayIST } from "@/lib/istDate";
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PackagePlus, ShoppingCart, AlertCircle, PackageOpen, RefreshCw, Download, Search, Calendar } from 'lucide-react';
import { fetchStockMovements, type StockMovementRow } from '@/app/pos/actions';
import UserRoleFilter from "@/app/components/UserRoleFilter";
import { matchesRoleFilter, type RoleFilter } from "@/lib/userRole";
import { formatBaseQty, type Measure } from '@/lib/inventory';

type MoveType =
  | 'OPENING'
  | 'PURCHASE'
  | 'SALE'
  | 'CUSTOMER_RETURN'
  | 'SUPPLIER_RETURN'
  | 'DAMAGE'
  | 'CORRECTION'
  | 'PACK_OUT'
  | 'PACK_IN'
  | 'RESTOCK'
  | 'RETURN'
  | 'EDIT'
  | 'VOID';
type Range = 'all' | 'today' | 'week' | 'month' | 'custom';

const TYPE_META: Record<MoveType, { label: string; cls: string }> = {
  OPENING: { label: 'Opening', cls: 'border-violet-200 bg-violet-50 text-violet-700' },
  PURCHASE: { label: 'Supplier In', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  SALE: { label: 'Sale', cls: 'border-[#2F6FED]/25 bg-white text-shop' },
  CUSTOMER_RETURN: { label: 'Cust. Return', cls: 'border-blue-200 bg-blue-50 text-blue-700' },
  SUPPLIER_RETURN: { label: 'To Supplier', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
  DAMAGE: { label: 'Lost / Damaged', cls: 'border-orange-200 bg-orange-50 text-orange-700' },
  CORRECTION: { label: 'Recount', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  PACK_OUT: { label: 'Packed Out', cls: 'border-teal-200 bg-teal-50 text-teal-700' },
  PACK_IN: { label: 'Packed In', cls: 'border-teal-200 bg-teal-50 text-teal-700' },
  RESTOCK: { label: 'Restock', cls: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  RETURN: { label: 'Return', cls: 'border-blue-200 bg-blue-50 text-blue-700' },
  EDIT: { label: 'Edited', cls: 'border-gray-200 bg-gray-100 text-gray-700' },
  VOID: { label: 'Bill Cancelled', cls: 'border-slate-300 bg-slate-50 text-slate-700' },
};

/**
 * Reasons are stored as "TYPE: [Variant] note" (older rows: "sale" or
 * "TYPE: note"). A [Variant] tag means the counts are that variant's.
 */
const parseReason = (
  reason: string,
  adjustment: number,
): { type: MoveType; note: string; variant: string } => {
  const raw = (reason || '').trim();
  if (/^sale$/i.test(raw)) return { type: 'SALE', note: '', variant: '' };
  const m = /^(OPENING|RESTOCK|SALE|DAMAGE|RETURN|CORRECTION|EDIT)\s*:\s*(.*)$/i.exec(raw);
  if (m) {
    let rest = m[2].trim();
    let variant = '';
    const v = /^\[([^\]]+)\]\s*(.*)$/.exec(rest);
    if (v) {
      variant = v[1].trim();
      rest = v[2].trim();
    }
    const note = rest === 'Manual stock adjustment' ? '' : rest;
    return { type: m[1].toUpperCase() as MoveType, note, variant };
  }
  return { type: adjustment >= 0 ? 'RESTOCK' : 'DAMAGE', note: raw, variant: '' };
};

const startOf = (range: Range): Date | null => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === 'today') return d;
  if (range === 'week') { d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; } // Monday
  if (range === 'month') return new Date(now.getFullYear(), now.getMonth(), 1);
  return null;
};

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const downloadCsv = (filename: string, header: string[], rows: unknown[][]) => {
  const body = [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

const today = () => todayIST();

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export default function StockMovements() {
  const [rows, setRows] = useState<StockMovementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | MoveType>('ALL');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await fetchStockMovements());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const parsed = useMemo(
    () =>
      rows.map(r => {
        // Loose / packaged rows carry their own type, quantities (mg / ml / packs) and user.
        if (r.movement_type && r.movement_type in TYPE_META) {
          const measure: Measure = r.unit === 'mg' ? 'WEIGHT' : r.unit === 'ml' ? 'VOLUME' : 'COUNT';
          const word = (r.pack_type || 'pack').toLowerCase();
          const fmt = (n: number | null) => (n === null ? '—' : formatBaseQty(n, measure, word));
          const change = Number(r.quantity) || 0;
          return {
            ...r,
            type: r.movement_type as MoveType,
            note: r.notes || '',
            // Packing runs carry an internal id as reference; show it short.
            reference_id:
              (r.movement_type === 'PACK_IN' || r.movement_type === 'PACK_OUT') && r.reference_id
                ? `Packing run #${String(r.reference_id).slice(0, 8)}`
                : r.reference_id,
            variant: r.item_label || '',
            product_name: `${r.product_name}${r.item_label ? ` – ${r.item_label}` : ''}`,
            kind: r.sell_type === 'LOOSE' ? 'Loose' : r.sell_type === 'PACKAGED' ? 'Packaged' : '',
            changeLabel: `${change > 0 ? '+' : change < 0 ? '−' : ''}${fmt(Math.abs(change))}`,
            levelLabel: `${fmt(r.qty_before)} → ${fmt(r.qty_after)}`,
            sign: Math.sign(change),
          };
        }
        const p = parseReason(r.reason, r.adjustment);
        return {
          ...r,
          ...p,
          product_name: p.variant ? `${r.product_name} (${p.variant})` : r.product_name,
          kind: '',
          changeLabel: signed(r.adjustment),
          levelLabel: `${r.old_quantity ?? '—'} → ${r.new_quantity ?? '—'}`,
          sign: Math.sign(r.adjustment),
        };
      }),
    [rows],
  );

  // Period and user role: both the cards and the ledger follow them.
  const inRange = useMemo(() => {
    const byRole = parsed.filter(r => matchesRoleFilter(r.actor, roleFilter));
    if (range === 'custom') {
      // An empty date means no limit on that side.
      const a = from ? new Date(`${from}T00:00:00`).getTime() : -Infinity;
      const b = to ? new Date(`${to}T23:59:59.999`).getTime() : Infinity;
      return byRole.filter(r => { const t = new Date(r.created_at).getTime(); return t >= a && t <= b; });
    }
    const start = startOf(range);
    return start ? byRole.filter(r => new Date(r.created_at) >= start) : byRole;
  }, [parsed, range, from, to, roleFilter]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inRange.filter(r => {
      if (typeFilter !== 'ALL' && r.type !== typeFilter) return false;
      if (!q) return true;
      return [r.product_name, r.reference_id, r.note, r.actor].some(v => (v || '').toLowerCase().includes(q));
    });
  }, [inRange, search, typeFilter]);

  // Counted as entries: kilograms, litres and packs are never added together.
  const stats = useMemo(() => {
    let incoming = 0, sold = 0, lost = 0, packed = 0;
    for (const r of inRange) {
      if (r.type === 'SALE') sold += 1;
      else if (r.type === 'DAMAGE' || r.type === 'SUPPLIER_RETURN') lost += 1;
      else if (r.type === 'PACK_IN') packed += 1;
      else if (r.type !== 'PACK_OUT' && r.sign > 0) incoming += 1;
    }
    return { incoming, sold, lost, packed };
  }, [inRange]);

  const exportMovements = () =>
    downloadCsv(
      `stock-movements-${today()}.csv`,
      ['Date & Time', 'Product', 'Selling Type', 'Movement', 'Change', 'Stock Before → After', 'Reference', 'User', 'Note'],
      visible.map(r => [fmtDateTime(r.created_at), r.product_name, r.kind, TYPE_META[r.type].label, r.changeLabel, r.levelLabel, r.reference_id, r.actor, r.note]),
    );

  const cards = [
    { label: 'Stock In', value: String(stats.incoming), Icon: PackagePlus, box: 'bg-emerald-50 text-emerald-600 border-emerald-200', text: 'text-emerald-700' },
    { label: 'Sales', value: String(stats.sold), Icon: ShoppingCart, box: 'bg-white text-shop border-[#2F6FED]/25', text: 'text-shop' },
    { label: 'Lost / Returned Out', value: String(stats.lost), Icon: AlertCircle, box: 'bg-orange-50 text-orange-600 border-orange-200', text: 'text-orange-600' },
    { label: 'Packing Runs', value: String(stats.packed), Icon: PackageOpen, box: 'bg-[#002A9A] text-white border-[#002A9A]', text: 'text-[#111111]' },
  ];

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      <div>
        <h2 className="text-[28px] font-black tracking-tight text-black">Stock Movements</h2>
        <p className="mt-1 text-xs font-semibold text-black">
          Every change to stock: opening, supplier deliveries, sales, packing, returns, losses and recounts, with before and after levels.
        </p>
      </div>

      {/* RANGE + EXPORTS */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-gray-200 bg-gray-50 p-1">
          {([['all', 'All Time'], ['today', 'Today'], ['week', 'This Week'], ['month', 'This Month']] as [Range, string][]).map(([k, label]) => (
            <button key={k} onClick={() => setRange(k)}
              className={`rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition-colors ${range === k ? 'bg-[#002A9A] text-white shadow-sm' : 'text-black hover:bg-white'}`}>
              {label}
            </button>
          ))}
          <button onClick={() => setRange('custom')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition-colors ${range === 'custom' ? 'bg-[#002A9A] text-white shadow-sm' : 'text-black hover:bg-white'}`}>
            <Calendar size={13} /> Custom Range
          </button>
          {range === 'custom' && (
            <span className="flex items-center gap-1.5 px-1">
              <DateParts value={from} onChange={(v: string) => setFrom(v)} />
              <span className="text-xs text-gray-500">to</span>
              <DateParts value={to} onChange={(v: string) => setTo(v)} />
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => void load()} disabled={loading} title="Refresh"
            className="rounded-lg border border-gray-200 bg-white p-2 text-black hover:bg-gray-50 disabled:opacity-50">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <button onClick={exportMovements}
            className="flex items-center gap-1.5 rounded-lg bg-[#002A9A] px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-white hover:brightness-95">
            <Download size={14} /> Movements CSV
          </button>
        </div>
      </div>

      {/* STAT CARDS */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {cards.map(c => (
          <div key={c.label} className="flex items-center gap-4 rounded-2xl border border-gray-200 bg-white px-3.5 py-4 sm:px-5 sm:py-5 shadow-sm">
            <span className={`max-sm:hidden flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border ${c.box}`}>
              <c.Icon size={20} />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-gray-800">{c.label}</p>
              <p className={`text-xl font-black ${c.text}`}>
                {c.value} <span className="text-sm font-bold">entries</span>
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* LEDGER */}
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-gray-50/60 px-4 py-3">
          <h3 className="text-sm font-black uppercase tracking-wider text-black">Movement Audit Ledger ({visible.length})</h3>
          {/* Same fields as the Advance Orders filters: label on top, control under it. */}
          <div className="grid w-full grid-cols-2 gap-3 sm:w-auto sm:grid-cols-[16rem_11rem_11rem]">
            <label className="block max-sm:col-span-2">
              <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Search</span>
              <span className="relative block">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Product, bill no. or note..."
                  className="w-full rounded-xl border border-black/10 bg-white py-2.5 pl-8 pr-3 text-xs font-semibold outline-none focus:border-[#2F6FED]" />
              </span>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Movement Type</span>
              <select value={typeFilter} onChange={e => setTypeFilter(e.target.value as 'ALL' | MoveType)}
                className="w-full cursor-pointer rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-bold outline-none focus:border-[#2F6FED]">
                <option value="ALL">All Types</option>
                {(Object.keys(TYPE_META) as MoveType[]).map(t => <option key={t} value={t}>{TYPE_META[t].label}</option>)}
              </select>
            </label>
            <UserRoleFilter value={roleFilter} onChange={setRoleFilter} />
          </div>
        </div>

        <div className="max-h-[36rem] overflow-auto">
          <table className="w-full md:min-w-[760px] text-left text-xs max-md:block">
            <thead className="max-md:hidden sticky top-0 bg-white">
              <tr className="border-b border-gray-200 text-[11px] font-bold uppercase tracking-wider text-black">
                <th className="px-4 py-3">Date &amp; Time</th>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3 text-right">Change</th>
                <th className="px-4 py-3 text-right">Stock Level</th>
                <th className="px-4 py-3">Reference / Note</th>
                <th className="px-4 py-3">User</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {visible.map(r => (
                <tr key={r.id} className="border-b border-gray-100 last:border-0 hover:bg-gray-50/60 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-gray-700 max-md:order-5 max-md:p-0">{fmtDateTime(r.created_at)}</td>
                  <td className="px-4 py-3 font-bold text-black max-md:order-1 max-md:p-0">
                    {r.product_name}
                    {r.kind && <span className={`ml-1.5 rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${r.kind === 'Loose' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'}`}>{r.kind}</span>}
                  </td>
                  <td className="px-4 py-3 max-md:order-3 max-md:p-0">
                    <span className={`rounded-md border px-2 py-1 text-[10px] font-bold uppercase tracking-wider ${TYPE_META[r.type].cls}`}>
                      {TYPE_META[r.type].label}
                    </span>
                  </td>
                  <td className={`whitespace-nowrap px-4 py-3 text-right font-black max-md:order-2 max-md:p-0 ${r.sign > 0 ? 'text-emerald-600' : r.sign < 0 ? 'text-red-600' : 'text-gray-500'}`}>
                    {r.changeLabel}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-bold text-black max-md:order-4 max-md:p-0">
                    <span className="font-medium md:hidden">Stock </span>
                    {r.levelLabel}
                  </td>
                  <td className="px-4 py-3 font-medium text-gray-600 max-md:order-7 max-md:col-span-2 max-md:p-0">
                    {[r.reference_id, r.note].filter(Boolean).join(' · ') || '—'}
                  </td>
                  <td className="px-4 py-3 font-medium capitalize text-gray-600 max-md:order-6 max-md:p-0 max-md:text-right">{r.actor || '—'}</td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-sm font-medium text-gray-500">
                    {loading ? 'Loading movements…' : 'No stock movements match the current filters.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
