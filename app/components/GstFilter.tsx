"use client";

import React from "react";
import { isGstBill } from "@/lib/analytics";

export type GstFilterValue = "ALL" | "GST" | "NONGST";

const OPTIONS: [GstFilterValue, string][] = [
  ["ALL", "All Bills"],
  ["GST", "GST Bills"],
  ["NONGST", "Non-GST Bills"],
];

/** True when a bill / credit / advance / quotation belongs to the chosen GST filter. */
export function matchesGstFilter(record: unknown, value: GstFilterValue): boolean {
  if (value === "ALL") return true;
  return isGstBill(record) === (value === "GST");
}

/**
 * "GST / Non-GST", label above the dropdown: the same field in Order History, Advance Orders,
 * Outstanding Credits and Quotations (next to Filter by User Role).
 */
export default function GstFilter({ value, onChange }: { value: GstFilterValue; onChange: (v: GstFilterValue) => void }) {
  return (
    <label className="block" title="Bills with GST, or bills without GST">
      <span className="block whitespace-nowrap text-[9px] font-black uppercase tracking-wider text-black mb-1.5">GST / Non-GST</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as GstFilterValue)}
        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:border-[#2F6FED] cursor-pointer"
      >
        {OPTIONS.map(([key, label]) => (
          <option key={key} value={key}>{label}</option>
        ))}
      </select>
    </label>
  );
}
