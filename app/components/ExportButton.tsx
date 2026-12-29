"use client";

import React from "react";
import { Download } from "lucide-react";

const look =
  "inline-flex shrink-0 whitespace-nowrap items-center rounded-xl border-2 border-[#002A9A] bg-white font-black uppercase tracking-wider text-[#002A9A] hover:bg-[#002A9A]/10 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer";

/**
 * Export CSV / Export Excel. On computers and tablets it ends the filter row; on phones a compact one
 * (`phone`) sits at the right of the page's heading, so it never takes a full line of its own.
 */
export default function ExportButton({
  onClick,
  label = "Export CSV",
  title,
  disabled,
  phone = false,
}: {
  onClick: () => void;
  label?: string;
  title?: string;
  disabled?: boolean;
  phone?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      disabled={disabled}
      className={`${look} ${phone ? "h-9 gap-1.5 px-3 text-[10px] sm:hidden" : "gap-2 px-4 py-2.5 text-[11px] max-sm:hidden"}`}
    >
      <Download className={phone ? "w-3.5 h-3.5" : "w-4 h-4"} /> {label}
    </button>
  );
}

/** The line under a page title: the short description and, on phones, that page's compact export button. */
export function SubtitleWithExport({ children, exportButton }: { children: React.ReactNode; exportButton?: React.ReactNode }) {
  return (
    <div className="mt-1 max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-3">
      <p className="min-w-0 text-xs font-semibold text-black/70">{children}</p>
      {exportButton}
    </div>
  );
}
