'use client'

import React from 'react'
import { AlertCircle, ShoppingCart, X, ScanBarcode } from 'lucide-react'
export interface BarcodeRedirectDialogProps {
  pendingBarcode: string | null
  onConfirm: (barcode: string) => void
  onCancel: () => void
}

export const BarcodeRedirectDialog: React.FC<BarcodeRedirectDialogProps> = ({
  pendingBarcode,
  onConfirm,
  onCancel,
}) => {
  if (!pendingBarcode) return null

  const handleConfirm = () => onConfirm(pendingBarcode)
  const handleCancel = () => onCancel()

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCancel()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-150"
    >
      <div className="bg-white rounded-3xl w-full max-w-sm border border-[#F3F4F6] shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-gradient-to-br from-[#EEF4FF] via-white to-[#DCE7FD] p-4 border-b border-[#2F6FED]/30 flex items-center justify-between text-black">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] flex items-center justify-center text-black shrink-0 shadow-md shadow-[#2F6FED]/20">
              <ScanBarcode size={20} />
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-base font-black tracking-tight text-black">
                Barcode Scanned
              </h3>
              <p className="text-[11px] font-mono font-bold text-[#1E3A8A] truncate mt-0.5">
                {pendingBarcode}
              </p>
            </div>
          </div>
          <button
            onClick={handleCancel}
            className="w-8 h-8 rounded-xl border border-black/10 bg-white flex items-center justify-center text-black hover:bg-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-3 bg-[#FAFAFA]">
          <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-950 text-xs">
            <AlertCircle size={17} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold leading-relaxed">
                A barcode was scanned with the hardware reader while you are on another section.
              </p>
            </div>
          </div>
          <p className="text-xs text-gray-700 font-medium px-1">
            Would you like to switch to the <span className="text-black font-semibold">Billing Panel</span> and add this item to the order?
          </p>
        </div>

        {/* Actions */}
        <div className="px-5 py-3.5 bg-white border-t border-[#F3F4F6] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={handleCancel}
            className="px-4 py-2 text-xs font-semibold rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="px-5 py-2 text-xs font-semibold rounded-xl bg-[#1D4ED8] border border-[#1D4ED8] text-white hover:bg-[#1E3A8A] transition-all shadow-md flex items-center gap-1.5 cursor-pointer hover:scale-[1.02]"
          >
            <ShoppingCart size={14} />
            <span>Go to Billing</span>
          </button>
        </div>
      </div>
    </div>
  )
}
