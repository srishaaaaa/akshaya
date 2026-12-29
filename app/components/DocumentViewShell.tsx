"use client";

import React from "react";
import { ExternalLink, Printer, X } from "lucide-react";

/**
 * The window a saved document opens in from its sheet icon: Order History invoices and Quotations.
 * One component, so both have the same toolbar: Print, Full Page and X, and nothing else.
 */
export default function DocumentViewShell({
  title,
  number,
  printLabel,
  onPrint,
  printDisabled = false,
  fullPageHref,
  onClose,
  children,
}: {
  title: string;
  number: string;
  printLabel: string;
  onPrint: () => void;
  printDisabled?: boolean;
  fullPageHref: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[400] flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150" role="dialog" aria-modal="true" aria-label={`${title} ${number}`}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl h-[92dvh] sm:h-[88dvh] flex flex-col overflow-hidden border border-neutral-300 transform scale-100 animate-in zoom-in-95 duration-150">
        {/* Header Bar — Streamlined Single-Action Layout */}
        <div className="px-4 py-3 flex flex-wrap gap-y-2.5 justify-between items-center bg-gradient-to-br from-[#E6EEFD] via-white to-[#DCE7FD] text-black border-b border-[#2F6FED]/30 shrink-0">
          <div className="flex min-w-0 items-center gap-2 max-sm:basis-[calc(100%-3rem)] sm:gap-3">
            <span className="w-2.5 h-2.5 rounded-full bg-[#002A9A]" />
            <h3 className="font-black text-xs uppercase tracking-wider flex items-center gap-1.5 max-sm:flex-wrap max-sm:gap-y-0 whitespace-nowrap text-black">
              <span>{title}</span>
              <span className="text-[#001F73] tabular-nums">#{number}</span>
            </h3>
          </div>

          <div className="contents sm:flex sm:items-center sm:gap-2">
            <button
              type="button"
              onClick={onPrint}
              disabled={printDisabled}
              className="flex items-center gap-1.5 text-xs font-bold text-white px-3 py-1.5 whitespace-nowrap max-sm:order-3 max-sm:flex-1 max-sm:justify-center max-sm:py-2.5 bg-[#002A9A] hover:bg-[#001F73] rounded-lg transition-colors cursor-pointer shadow-xs disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              <span>{printLabel}</span>
            </button>

            <a
              href={fullPageHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-bold text-black px-2.5 py-1.5 max-sm:order-4 max-sm:ml-2 max-sm:flex-1 max-sm:justify-center max-sm:py-2.5 bg-white border border-black/10 hover:bg-black/5 rounded-lg transition-colors flex items-center gap-1"
            >
              <span>Full Page</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="max-sm:order-2 w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#002A9A] hover:border-[#002A9A] hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Content */}
        <div className="flex-1 w-full bg-[#F3F7FF] overflow-y-auto p-2 sm:p-6 flex flex-col items-center">
          {children}
        </div>
      </div>
    </div>
  );
}
