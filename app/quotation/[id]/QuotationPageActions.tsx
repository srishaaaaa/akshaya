"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Copy, Download, Printer } from "lucide-react";

const plain =
  "inline-flex items-center gap-1.5 text-xs font-medium text-zinc-800 hover:text-zinc-950 px-3 py-1.5 rounded-sm bg-white hover:bg-zinc-50 border border-zinc-200 transition-colors cursor-pointer";

/**
 * Toolbar of the full-page quotation, in the same format as the full-page invoice (InvoiceActions).
 * Customers open this page from WhatsApp too, so "Return to POS" shows only in a logged-in browser.
 */
export default function QuotationPageActions() {
  const [copied, setCopied] = useState(false);
  const [inPos, setInPos] = useState(false);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is only readable after mount
      setInPos(sessionStorage.getItem("pos_authorized") === "true" || localStorage.getItem("pos_authorized") === "true");
    } catch {
      /* storage blocked: a customer's view */
    }
  }, []);

  const copyLink = () => {
    void navigator.clipboard.writeText(window.location.href.split("?")[0]);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className={`w-full flex flex-wrap items-center ${inPos ? "justify-between" : "justify-end"} gap-3 bg-white border border-zinc-200/80 rounded-sm p-3 shadow-xs print:hidden`}>
      {inPos && (
        <Link
          href="/pos"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-950 px-3 py-1.5 rounded-sm bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Return to POS</span>
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={copyLink} className={plain}>
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 text-zinc-500" />}
          <span>{copied ? "Copied" : "Copy Link"}</span>
        </button>
        <button type="button" onClick={() => window.print()} className={plain}>
          <Download className="w-3.5 h-3.5 text-zinc-500" />
          <span>Save PDF</span>
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-white px-4 py-1.5 rounded-sm bg-[#002A9A] hover:bg-[#001F73] transition-colors cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>Print</span>
        </button>
      </div>
    </div>
  );
}
