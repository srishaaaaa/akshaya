"use client";

import React, { useState } from 'react';
import {
  X,
  SlidersHorizontal,
  Package,
  Plus,
  Minus,
  Undo2,
  Target,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { adjustProductStock, setVariantStock } from '@/app/pos/actions';
import type { ProductVariant } from '@/lib/types';

interface StockAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  product: {
    id: string;
    productId?: string;
    name: string;
    sku?: string;
    stockQuantity?: number;
    price?: number;
    variants?: ProductVariant[];
  } | null;
  /** Opened from a size / colour row: start with that variant selected. */
  initialVariantId?: string | null;
}

type AdjustType = 'RESTOCK' | 'RETURN' | 'DAMAGE' | 'CORRECTION';

const TYPES: {
  type: AdjustType;
  label: string;
  hint: string;
  hintClass: string;
  icon: typeof Plus;
  iconClass: string;
  verb: string;
  placeholder: string;
}[] = [
  { type: 'RESTOCK', label: 'Restock', hint: '+ Add', hintClass: 'text-emerald-600', icon: Plus, iconClass: 'text-shop', verb: 'Kg to add', placeholder: 'e.g. Received 50 kg from supplier' },
  { type: 'RETURN', label: 'Return', hint: '+ Add', hintClass: 'text-emerald-600', icon: Undo2, iconClass: 'text-blue-600', verb: 'Kg returned', placeholder: 'e.g. Customer returned unsold bag' },
  { type: 'DAMAGE', label: 'Loss / Dmg', hint: '− Deduct', hintClass: 'text-[#DC2626]', icon: Minus, iconClass: 'text-[#DC2626]', verb: 'Kg to deduct', placeholder: 'e.g. Spoiled or sprouted stock' },
  { type: 'CORRECTION', label: 'Reconcile', hint: 'Exact Set', hintClass: 'text-amber-600', icon: Target, iconClass: 'text-amber-600', verb: 'Exact stock (Kg)', placeholder: 'e.g. Weighed in godown today' },
];

const QUICK = [1, 5, 10, 25, 50, 100];

export default function StockAdjustmentModal({
  isOpen,
  onClose,
  onSuccess,
  product,
  initialVariantId,
}: StockAdjustmentModalProps) {
  const [adjustmentType, setAdjustmentType] = useState<AdjustType>('RESTOCK');
  const [qty, setQty] = useState<number | ''>('');
  const [reason, setReason] = useState('');
  // The parent mounts this modal fresh for each product, so state starts clean.
  const [variantId, setVariantId] = useState<string>(() =>
    initialVariantId && product?.variants?.some((v) => v.id === initialVariantId)
      ? initialVariantId
      : product?.variants?.[0]?.id ?? ''
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const variants = product?.variants ?? [];

  if (!isOpen || !product) return null;

  const variant = variants.find((v) => v.id === variantId) || null;
  const productStock = product.stockQuantity ?? 0;
  const currentStock = variant ? variant.stock : productStock;
  const numQty = typeof qty === 'number' && qty > 0 ? qty : 0;

  let newStock = currentStock;
  if (adjustmentType === 'RESTOCK' || adjustmentType === 'RETURN') newStock = currentStock + numQty;
  else if (adjustmentType === 'DAMAGE') newStock = Math.max(0, currentStock - numQty);
  else newStock = typeof qty === 'number' ? Math.max(0, qty) : currentStock;
  const netChange = newStock - currentStock;

  const active = TYPES.find((t) => t.type === adjustmentType)!;
  const isSet = adjustmentType === 'CORRECTION';

  const bump = (delta: number) =>
    setQty((q) => Math.max(0, (typeof q === 'number' ? q : 0) + delta));

  const handleSave = async () => {
    if (qty === '' || qty < 0) {
      setError('Please enter the weight in kg.');
      return;
    }
    if (netChange === 0) {
      setError('Nothing to change — the new stock is the same as the current stock.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const productId = product.productId || product.id;
      const note = reason.trim() || 'Manual stock adjustment';
      if (variant) {
        await setVariantStock({
          productId,
          variantId: variant.id,
          newStock,
          type: adjustmentType,
          note,
        });
      } else {
        await adjustProductStock({
          productId,
          adjustment: netChange,
          reason: `${adjustmentType}: ${note}`,
          oldQuantity: productStock,
          newQuantity: newStock,
        });
      }
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to adjust stock');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[110] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.3)] w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="relative flex items-center justify-between overflow-hidden px-5 py-4 bg-gradient-to-br from-[#EEF4FF] via-white to-[#DCE7FD] text-black border-b border-[#2F6FED]/30">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] text-black shadow-lg shadow-[#2F6FED]/20 flex items-center justify-center">
              <SlidersHorizontal size={17} />
            </span>
            <div>
              <h3 className="text-lg font-black tracking-tight text-black">Adjust Inventory Stock</h3>
              <p className="text-[11px] font-semibold text-black/60">
                Restock, return, deduct loss, or reconcile count
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Target item */}
          <div className="p-4 bg-gradient-to-r from-[#2F6FED]/15 via-[#2F6FED]/5 to-white border border-[#2F6FED]/40 rounded-xl flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[9px] font-black text-[#1D4ED8] uppercase tracking-wider flex items-center gap-1">
                <Package size={11} /> Target Item
              </p>
              <p className="text-sm font-black text-black mt-1 truncate">{product.name}</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[9px] font-black text-[#1D4ED8] uppercase tracking-wider">
                {variant ? `${variant.name} stock` : 'Current Stock'}
              </p>
              <p className="text-2xl font-black text-black mt-0.5">
                {currentStock} <span className="text-[10px] font-semibold text-gray-500">kg</span>
              </p>
            </div>
          </div>

          {variants.length > 0 && (
            <div>
              <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
                Variant <span className="text-[#1D4ED8]">*</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setVariantId(v.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                      v.id === variantId
                        ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white'
                        : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {v.name} <span className="opacity-70">· {v.stock}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Adjustment type */}
          <div>
            <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
              Select Adjustment Type <span className="text-[#1D4ED8]">*</span>
            </label>
            <div className="grid grid-cols-4 gap-2">
              {TYPES.map((t) => {
                const on = adjustmentType === t.type;
                return (
                  <button
                    key={t.type}
                    type="button"
                    onClick={() => {
                      setAdjustmentType(t.type);
                      setError('');
                    }}
                    className={`py-3 px-1 rounded-xl border flex flex-col items-center gap-1 transition-all cursor-pointer ${
                      on
                        ? 'border-[#1D4ED8] bg-[#1D4ED8] shadow-md [&_*]:!text-white'
                        : 'border-black/10 bg-white hover:border-black/30'
                    }`}
                  >
                    <span className={`w-8 h-8 rounded-full flex items-center justify-center ${on ? 'bg-white/20 border border-white/40' : 'bg-white/90 border border-black/10'}`}>
                      <t.icon size={14} className={on ? 'text-white' : t.iconClass} />
                    </span>
                    <span className="text-[11px] font-bold text-black">{t.label}</span>
                    <span className={`text-[9px] font-bold ${t.hintClass}`}>{t.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quantity */}
          <div className="p-3.5 bg-white border border-black/10 rounded-xl">
            <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-2">
              {active.verb} <span className="text-[#1D4ED8]">*</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => bump(-1)}
                className="w-11 h-11 rounded-xl bg-white border border-black/10 hover:bg-[#1D4ED8] hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                aria-label="Decrease"
              >
                <Minus size={16} />
              </button>
              <input
                type="number"
                min="0"
                inputMode="decimal"
                step="0.001"
                className="flex-1 min-w-0 h-11 bg-white border border-black/10 focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/15 rounded-xl text-center text-lg font-black text-black outline-none"
                placeholder={isSet ? String(currentStock) : '0'}
                value={qty}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => {
                  setError('');
                  setQty(e.target.value === '' ? '' : Math.max(0, Math.round((parseFloat(e.target.value) || 0) * 1000) / 1000));
                }}
                autoFocus
              />
              <button
                type="button"
                onClick={() => bump(1)}
                className="w-11 h-11 rounded-xl bg-white border border-black/10 hover:bg-[#1D4ED8] hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                aria-label="Increase"
              >
                <Plus size={16} />
              </button>
            </div>
            {!isSet && (
              <div className="flex items-center gap-1.5 mt-2.5 flex-wrap">
                <span className="text-[9px] font-black text-black uppercase tracking-wider mr-1">Quick:</span>
                {QUICK.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => bump(n)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-black/10 hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white text-[10px] font-black text-black cursor-pointer transition-colors"
                  >
                    +{n}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Summary */}
          <div className="px-3.5 py-2.5 bg-white border border-black/10 rounded-xl flex items-center justify-between text-xs">
            <span className="font-semibold text-gray-700">
              Current: <strong className="text-black">{currentStock} kg</strong>
              <span className="mx-1.5 text-gray-400">→</span>
              New Stock: <strong className="text-[#1D4ED8]">{Math.round(newStock * 1000) / 1000}</strong> kg
            </span>
            <span
              className={`font-black ${
                netChange > 0 ? 'text-emerald-600' : netChange < 0 ? 'text-[#DC2626]' : 'text-gray-400'
              }`}
            >
              {netChange > 0 ? `+${netChange}` : netChange}
            </span>
          </div>

          <div>
            <label className="block text-[9px] font-black text-black uppercase tracking-wider mb-1.5">
              Adjustment Note <span className="normal-case tracking-normal text-gray-400">(optional)</span>
            </label>
            <input
              type="text"
              className="w-full bg-white border border-black/10 focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/15 rounded-xl px-3 py-2.5 text-xs font-semibold text-black outline-none placeholder:font-medium placeholder:text-gray-400"
              placeholder={active.placeholder}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-700 flex items-center gap-2">
              <AlertCircle size={15} />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 bg-white border-t border-black/10 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl border border-black/10 bg-white font-black text-[11px] uppercase tracking-wider text-black hover:bg-black/5 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={submitting}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#1D4ED8] via-[#2F6FED] to-[#1D4ED8] text-black font-black text-[11px] uppercase tracking-wider shadow-md shadow-[#2F6FED]/30 hover:brightness-110 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer transition-all"
          >
            {submitting ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
            Update ({netChange > 0 ? `+${netChange}` : netChange})
          </button>
        </div>
      </div>
    </div>
  );
}
