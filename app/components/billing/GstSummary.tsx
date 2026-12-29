"use client";

import React from "react";
import { fmtRate, type RateBreakdown } from "@/lib/gst";

const money = (n: number) => `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The bill's GST, worked out from each line's own rate and Inclusive / Exclusive:
 * one block per rate with its taxable value and CGST / SGST halves.
 * "Incl. in total" GST is already inside the prices; "added" GST is on top of them.
 */
export default function GstSummary({ breakdown, compact = false }: { breakdown: RateBreakdown[]; compact?: boolean }) {
  const rows = breakdown.filter((r) => r.gst > 0 || r.taxable > 0);
  if (rows.length === 0) {
    return (
      <div className="flex justify-between items-center text-xs font-semibold text-black/70">
        <span>GST</span>
        <span>No GST on this bill</span>
      </div>
    );
  }
  const incl = rows.reduce((s, r) => s + r.inclusive, 0);
  const excl = rows.reduce((s, r) => s + r.exclusive, 0);
  const title = excl > 0 && incl > 0 ? "GST (part incl., part added)" : excl > 0 ? "GST (added to total)" : "GST (incl. in total)";
  const totalGst = rows.reduce((s, r) => s + r.gst, 0);
  return (
    <div className={`rounded-xl border border-black/10 bg-[#F3F7FF] ${compact ? "p-2" : "p-2.5"} space-y-1.5`} aria-label="GST breakdown">
      <div className="flex justify-between items-center">
        <span className="text-[10px] font-black uppercase tracking-wider text-[#001F73]">{title}</span>
        <span className="text-xs font-black font-mono text-black">{money(totalGst)}</span>
      </div>
      {rows.map((r) => (
        <div key={r.rate} className="space-y-0.5 border-t border-black/5 pt-1 text-[11px] font-semibold text-black">
          <div className="flex justify-between">
            <span>Taxable value{rows.length > 1 ? ` @ ${fmtRate(r.rate)}` : ""}</span>
            <span className="font-mono">{money(r.taxable)}</span>
          </div>
          <div className="flex justify-between text-black/80">
            <span>CGST @ {fmtRate(r.rate / 2)}</span>
            <span className="font-mono">{money(r.cgst)}</span>
          </div>
          <div className="flex justify-between text-black/80">
            <span>SGST @ {fmtRate(r.rate / 2)}</span>
            <span className="font-mono">{money(r.sgst)}</span>
          </div>
          {r.inclusive > 0 && r.exclusive > 0 && (
            <p className="text-[9px] font-bold uppercase tracking-wider text-black/65">
              {money(r.inclusive)} incl. · {money(r.exclusive)} added
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
