'use client'

import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Printer, Eye, Layers } from 'lucide-react'
import type { BarcodeQueueItem, BarcodeSettings, LabelSizeConfig } from '@/lib/barcode'
import { BarcodeLabel } from './BarcodeLabel'

interface BarcodeSheetPreviewModalProps {
  isOpen: boolean
  onClose: () => void
  items: BarcodeQueueItem[]
  sizeConfig: LabelSizeConfig
  settings: BarcodeSettings
  onPrint: () => void
}

export const BarcodeSheetPreviewModal: React.FC<BarcodeSheetPreviewModalProps> = ({
  isOpen,
  onClose,
  items,
  sizeConfig,
  settings,
  onPrint,
}) => {
  // Expand all selected queue items into individual labels based on `noOfLabels`
  const individualLabels: BarcodeQueueItem[] = []
  items
    .filter((it) => it.selected)
    .forEach((it) => {
      const count = Math.max(1, it.noOfLabels || 1)
      for (let i = 0; i < count; i++) {
        individualLabels.push(it)
      }
    })

  // Lock body scrolling and close on Escape
  useEffect(() => {
    if (!isOpen) return
    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = originalOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4 overflow-hidden animate-in fade-in duration-150">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 bg-white rounded-none sm:rounded-2xl max-w-4xl w-full h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[92dvh] border-0 sm:border border-black/10 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="relative flex items-center justify-between gap-3 overflow-hidden px-4 py-4 sm:px-6 border-b border-[#2F6FED]/30 bg-gradient-to-br from-[#E6EEFD] via-white to-[#DCE7FD] shrink-0">
          <div className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-[#2F6FED]/15 blur-3xl" />
          <div className="relative flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#D4E1FB] via-[#2F6FED] to-[#002A9A] text-black shadow-md shadow-[#2F6FED]/20">
              <Eye size={19} />
            </span>
            <div className="min-w-0">
              <p className="text-[9px] font-black uppercase tracking-[0.3em] text-[#002A9A]">Label Studio</p>
              <h3 className="text-lg sm:text-xl font-black tracking-tight text-black leading-tight">Print Preview</h3>
            </div>
          </div>
          <div className="relative flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-2 rounded-full border border-[#2F6FED]/50 bg-white px-3 py-1 text-[10px] font-black uppercase tracking-wider text-[#001F73]">
              <Layers size={12} /> {individualLabels.length} label{individualLabels.length === 1 ? '' : 's'}
              <span className="h-3 w-px bg-[#002A9A]/30" />
              {sizeConfig.widthMm} × {sizeConfig.heightMm} mm
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-9 h-9 rounded-xl border border-black/10 bg-white flex items-center justify-center text-black hover:bg-[#002A9A] hover:text-white transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Preview Sheet Body */}
        <div
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-8 bg-[#F3F7FF] flex justify-center" style={{ backgroundImage: 'radial-gradient(rgba(30,136,229,0.16) 1px, transparent 1px)', backgroundSize: '14px 14px' }}
        >
          <div className="flex flex-wrap items-start justify-center gap-5 w-full content-start">
            {individualLabels.map((label, idx) => (
              <div key={`${label.id}-${idx}`} className="flex flex-col items-center">
                <span className="mb-2 rounded-full border border-[#2F6FED]/40 bg-white px-2.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#001F73]">
                  Page {idx + 1}
                </span>
                <BarcodeLabel item={label} size={sizeConfig} settings={settings} maxWidth={230} maxHeight={170} />
              </div>
          ))}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-3 py-2 sm:px-6 sm:py-3.5 border-t border-black/10 bg-white shrink-0 gap-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
          <span className="flex items-center gap-2 text-[11px] sm:text-xs font-semibold text-black/70 truncate mr-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#10B981]" />
            {individualLabels.length} page{individualLabels.length === 1 ? '' : 's'} ready to print · {sizeConfig.name}
          </span>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-xl border border-black/10 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer shrink-0"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                onClose()
                onPrint()
              }}
              className="px-4 py-2 sm:px-6 sm:py-2.5 rounded-xl bg-gradient-to-r from-[#002A9A] via-[#2F6FED] to-[#002A9A] border border-[#2F6FED] text-black text-[11px] font-black uppercase tracking-wider hover:brightness-110 transition-all shadow-md shadow-[#2F6FED]/30 flex items-center gap-1.5 sm:gap-2 cursor-pointer shrink-0"
            >
              <Printer size={15} /> Print Labels
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
