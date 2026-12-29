"use client";

import React, { useRef, useState } from 'react';
import {
  X,
  SlidersHorizontal,
  Package,
  Plus,
  Minus,
  Undo2,
  Target,
  Truck,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { adjustStockItem } from '@/app/pos/actions';
import type { ProductVariant, StockAdjustType } from '@/lib/types';
import {
  formatBaseQty,
  measureOf,
  packWord,
  parseNonNegative,
  roundBase,
  toBase,
  unitLabel,
  unitsForMeasure,
  type Unit,
} from '@/lib/inventory';
import { toast } from '@/lib/toast';

interface StockAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  product: {
    id: string;
    productId?: string;
    name: string;
    variants?: ProductVariant[];
  } | null;
  /** Opened from one selling option's row: start with it selected. */
  initialVariantId?: string | null;
  /** Opened from a variant's own Adjust button: only that variant can be adjusted. */
  lockVariant?: boolean;
  /** Who is making the change (shown in Stock Movements). */
  actor?: string | null;
}

const TYPES: {
  type: StockAdjustType;
  label: string;
  hint: string;
  hintClass: string;
  icon: typeof Plus;
  iconClass: string;
  verb: string;
  placeholder: string;
  refLabel: string;
  refPlaceholder: string;
}[] = [
  { type: 'PURCHASE', label: 'Supplier In', hint: '+ Add', hintClass: 'text-emerald-600', icon: Truck, iconClass: 'text-shop', verb: 'Quantity received', placeholder: 'e.g. Delivery from supplier', refLabel: 'Supplier bill no.', refPlaceholder: 'Optional' },
  { type: 'CUSTOMER_RETURN', label: 'Cust. Return', hint: '+ Add', hintClass: 'text-emerald-600', icon: Undo2, iconClass: 'text-blue-600', verb: 'Quantity returned', placeholder: 'e.g. Customer returned unopened pack', refLabel: 'Invoice no.', refPlaceholder: 'INV-…  (checked against what it sold)' },
  { type: 'SUPPLIER_RETURN', label: 'To Supplier', hint: '− Deduct', hintClass: 'text-[#DC2626]', icon: Truck, iconClass: 'text-[#DC2626]', verb: 'Quantity sent back', placeholder: 'e.g. Returned damaged lot to supplier', refLabel: 'Supplier bill / debit note', refPlaceholder: 'Optional' },
  { type: 'DAMAGE', label: 'Loss / Dmg', hint: '− Deduct', hintClass: 'text-[#DC2626]', icon: Minus, iconClass: 'text-[#DC2626]', verb: 'Quantity to deduct', placeholder: 'e.g. Spoiled / spilled', refLabel: 'Reference', refPlaceholder: 'Optional' },
  { type: 'CORRECTION', label: 'Recount', hint: 'Exact Set', hintClass: 'text-amber-600', icon: Target, iconClass: 'text-amber-600', verb: 'Exact stock counted', placeholder: 'e.g. Monthly shelf count', refLabel: 'Reference', refPlaceholder: 'Optional' },
];

const newKey = () => `adj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export default function StockAdjustmentModal({
  isOpen,
  onClose,
  onSuccess,
  product,
  initialVariantId,
  lockVariant = false,
  actor,
}: StockAdjustmentModalProps) {
  const options = (product?.variants ?? []).filter((v) => v.sellType);
  const [adjustmentType, setAdjustmentType] = useState<StockAdjustType>('PURCHASE');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  // The parent mounts this modal fresh for each product, so state starts clean.
  const [variantId, setVariantId] = useState<string>(() =>
    initialVariantId && options.some((v) => v.id === initialVariantId) ? initialVariantId : options[0]?.id ?? '',
  );
  const variant = options.find((v) => v.id === variantId) || null;
  const isLoose = variant?.sellType === 'LOOSE';
  const [entryUnit, setEntryUnit] = useState<Unit>(() => (variant?.unit as Unit) || 'piece');
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  // A retry key per opening: double clicks and network retries apply once.
  const keyRef = useRef(newKey());

  if (!isOpen || !product) return null;

  if (!variant) {
    return (
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[110] flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl p-6 max-w-sm text-center space-y-3">
          <p className="text-sm font-black text-black">{product.name}</p>
          <p className="text-xs font-semibold text-black/70">
            This product has no selling options yet. Edit it and add Loose and / or a package size first.
          </p>
          <button onClick={onClose} className="px-5 py-2 rounded-xl bg-[#002A9A] text-white text-[11px] font-black uppercase tracking-wider cursor-pointer">Close</button>
        </div>
      </div>
    );
  }

  const unit = (variant.unit as Unit) || 'piece';
  const measure = isLoose ? measureOf(unit) : 'COUNT';
  const countWord = packWord(variant.packType);
  const fmt = (base: number) => (isLoose ? formatBaseQty(base, measure) : formatBaseQty(base, 'COUNT', countWord));
  const currentBase = variant.stockBase ?? 0;

  const parsed = parseNonNegative(qty);
  const wholeOk = isLoose || (parsed !== null && Number.isInteger(parsed));
  const qtyBase = parsed === null ? null : isLoose ? toBase(parsed, entryUnit) : parsed;

  let newBase = currentBase;
  if (qtyBase !== null) {
    if (adjustmentType === 'PURCHASE' || adjustmentType === 'CUSTOMER_RETURN') newBase = currentBase + qtyBase;
    else if (adjustmentType === 'SUPPLIER_RETURN' || adjustmentType === 'DAMAGE') newBase = currentBase - qtyBase;
    else newBase = qtyBase;
  }
  newBase = roundBase(newBase);
  const netChange = roundBase(newBase - currentBase);

  const active = TYPES.find((t) => t.type === adjustmentType)!;
  const isSet = adjustmentType === 'CORRECTION';

  const bump = (delta: number) => {
    setConfirming(false);
    setQty((q) => String(Math.max(0, (parseNonNegative(q) || 0) + delta)));
  };

  const handleSave = async () => {
    setError('');
    if (qty.trim() === '' || parsed === null) return setError('Enter a valid quantity (0 or more).');
    if (!wholeOk) return setError(`Packs are counted in whole numbers.`);
    if (!isSet && (qtyBase ?? 0) <= 0) return setError('Enter a quantity greater than 0.');
    if (newBase < 0) return setError(`Only ${fmt(currentBase)} in stock: stock cannot go below 0.`);
    if (netChange === 0) return setError('Nothing to change: the new stock is the same as the current stock.');
    if (!confirming) {
      setConfirming(true);
      return;
    }

    setSubmitting(true);
    try {
      const res = await adjustStockItem({
        itemId: variant.id,
        type: adjustmentType,
        qtyBase: isSet ? newBase : Math.abs(qtyBase ?? 0),
        reference: reference.trim() || null,
        notes: reason.trim() || null,
        actor: actor || null,
        key: keyRef.current,
      });
      if (!res.success) {
        setError(res.error || 'Failed to adjust stock');
        setConfirming(false);
        return;
      }
      toast.success(`${product.name} – ${variant.name}: ${fmt(currentBase)} → ${fmt(newBase)}`);
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to adjust stock');
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[110] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.3)] w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[92dvh]">
        {/* Header */}
        <div className="relative flex items-center justify-between overflow-hidden px-5 py-4 bg-gradient-to-br from-[#E6EEFD] via-white to-[#DCE7FD] text-black border-b border-[#2F6FED]/30">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#D4E1FB] via-[#2F6FED] to-[#002A9A] text-black shadow-lg shadow-[#2F6FED]/20 flex items-center justify-center">
              <SlidersHorizontal size={17} />
            </span>
            <div>
              <h3 className="text-lg font-black tracking-tight text-black">Adjust Inventory Stock</h3>
              <p className="text-[11px] font-semibold text-black/70">
                Supplier delivery, returns, losses or a recount
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#002A9A] hover:text-white transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Target item */}
          <div className="p-4 bg-gradient-to-r from-[#2F6FED]/15 via-[#2F6FED]/5 to-white border border-[#2F6FED]/40 rounded-xl flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[9px] font-black text-[#002A9A] uppercase tracking-wider flex items-center gap-1">
                <Package size={11} /> Target Item
              </p>
              <p className="text-sm font-black text-black mt-1 truncate">{product.name}</p>
              <p className="text-[11px] font-bold text-[#001F73]">{variant.name}{isLoose ? ' (loose)' : ''}</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[9px] font-black text-[#002A9A] uppercase tracking-wider">Current Stock</p>
              <p className="text-xl font-black text-black mt-0.5">{fmt(currentBase)}</p>
            </div>
          </div>

          {options.length > 1 && !lockVariant && (
            <div>
              <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
                Selling Option <span className="text-[#002A9A]">*</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {options.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setVariantId(v.id);
                      setEntryUnit((v.unit as Unit) || 'piece');
                      setQty('');
                      setConfirming(false);
                      setError('');
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                      v.id === variantId ? 'border-[#002A9A] bg-[#002A9A] text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {v.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Adjustment type */}
          <div>
            <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
              Select Adjustment Type <span className="text-[#002A9A]">*</span>
            </label>
            <div className="grid grid-cols-5 gap-1.5">
              {TYPES.map((t) => {
                const on = adjustmentType === t.type;
                return (
                  <button
                    key={t.type}
                    type="button"
                    onClick={() => {
                      setAdjustmentType(t.type);
                      setConfirming(false);
                      setError('');
                    }}
                    className={`py-2.5 px-1 rounded-xl border flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      on ? 'border-[#002A9A] bg-[#002A9A] shadow-md [&_*]:!text-white' : 'border-black/10 bg-white hover:border-black/30'
                    }`}
                  >
                    <span className={`w-7 h-7 rounded-full flex items-center justify-center ${on ? 'bg-white/20 border border-white/40' : 'bg-white/90 border border-black/10'}`}>
                      <t.icon size={13} className={on ? 'text-white' : t.iconClass} />
                    </span>
                    <span className="text-[10px] font-bold text-black text-center leading-tight">{t.label}</span>
                    <span className={`text-[9px] font-bold ${t.hintClass}`}>{t.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quantity */}
          <div className="p-3.5 bg-white border border-black/10 rounded-xl">
            <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-2">
              {active.verb} <span className="text-[#002A9A]">*</span>
            </label>
            <div className="flex items-center gap-2">
              {!isLoose && (
                <button type="button" onClick={() => bump(-1)} aria-label="Decrease"
                  className="w-11 h-11 rounded-xl bg-white border border-black/10 hover:bg-[#002A9A] hover:text-white flex items-center justify-center cursor-pointer transition-colors">
                  <Minus size={16} />
                </button>
              )}
              <input
                type="number"
                min="0"
                step={isLoose ? 'any' : '1'}
                inputMode="decimal"
                className="flex-1 min-w-0 h-11 bg-white border border-black/10 focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/15 rounded-xl text-center text-lg font-black text-black outline-none"
                placeholder="0"
                value={qty}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => {
                  setError('');
                  setConfirming(false);
                  setQty(e.target.value);
                }}
                autoFocus
              />
              {isLoose ? (
                <select
                  value={entryUnit}
                  onChange={(e) => { setEntryUnit(e.target.value as Unit); setConfirming(false); }}
                  className="h-11 rounded-xl border border-black/10 bg-white px-3 text-sm font-black focus:outline-none focus:border-[#2F6FED] cursor-pointer"
                  aria-label="Unit"
                >
                  {unitsForMeasure(measure).map((u) => (
                    <option key={u} value={u}>{unitLabel(u)}</option>
                  ))}
                </select>
              ) : (
                <button type="button" onClick={() => bump(1)} aria-label="Increase"
                  className="w-11 h-11 rounded-xl bg-white border border-black/10 hover:bg-[#002A9A] hover:text-white flex items-center justify-center cursor-pointer transition-colors">
                  <Plus size={16} />
                </button>
              )}
            </div>
            {!isLoose && <p className="mt-1.5 text-[10px] font-semibold text-black/65">In {formatBaseQty(2, 'COUNT', countWord).replace(/^\S+ /, '')} (whole numbers).</p>}
          </div>

          {/* Summary */}
          <div className="px-3.5 py-2.5 bg-white border border-black/10 rounded-xl flex items-center justify-between text-xs gap-2">
            <span className="font-semibold text-gray-700">
              Current: <strong className="text-black">{fmt(currentBase)}</strong>
              <span className="mx-1.5 text-gray-500">→</span>
              New: <strong className={newBase < 0 ? 'text-[#DC2626]' : 'text-[#002A9A]'}>{newBase < 0 ? 'below 0' : fmt(newBase)}</strong>
            </span>
            <span className={`font-black whitespace-nowrap ${netChange > 0 ? 'text-emerald-600' : netChange < 0 ? 'text-[#DC2626]' : 'text-gray-500'}`}>
              {netChange > 0 ? '+' : netChange < 0 ? '−' : ''}{fmt(Math.abs(netChange))}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">{active.refLabel}</label>
              <input
                type="text"
                className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-xl px-3 py-2.5 text-xs font-semibold text-black outline-none placeholder:font-medium placeholder:text-gray-500"
                placeholder={active.refPlaceholder}
                value={reference}
                onChange={(e) => { setReference(e.target.value); setConfirming(false); }}
              />
            </div>
            <div>
              <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
                Note <span className="normal-case tracking-normal text-gray-500">(optional)</span>
              </label>
              <input
                type="text"
                className="w-full bg-white border border-black/10 focus:border-[#2F6FED] rounded-xl px-3 py-2.5 text-xs font-semibold text-black outline-none placeholder:font-medium placeholder:text-gray-500"
                placeholder={active.placeholder}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          </div>

          {confirming && !error && (
            <div className="p-3 bg-[#FFFBEB] border border-[#F59E0B]/40 rounded-xl text-xs font-bold text-[#92400E]">
              Confirm: {active.label} for {product.name} – {variant.name}, {fmt(currentBase)} → {fmt(newBase)}?
            </div>
          )}
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-700 flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 bg-white border-t border-black/10 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl border border-black/10 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={submitting}
            className="px-6 max-sm:px-4 whitespace-nowrap max-sm:tracking-normal py-2.5 rounded-xl bg-[#002A9A] hover:bg-[#001F73] text-white text-[11px] font-black uppercase tracking-wider transition-colors shadow-sm cursor-pointer flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {submitting ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
            {confirming ? 'Confirm Adjustment' : 'Save Adjustment'}
          </button>
        </div>
      </div>
    </div>
  );
}
