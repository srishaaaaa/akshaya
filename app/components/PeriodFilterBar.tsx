"use client";

import React from "react";
import DateParts from "@/app/components/DateParts";
import ExportButton from "@/app/components/ExportButton";
import { PERIOD_OPTIONS, type PeriodKey } from "@/lib/period";

/**
 * The filter bar beside a page title: Period buttons, From / To dates and Export CSV.
 * One component for Advance Orders, Quotations, Order History and Analytics, so they always look the same.
 */
export default function PeriodFilterBar({
  period,
  from,
  to,
  onChange,
  onExport,
  compact = false,
}: {
  period: PeriodKey;
  from: string;
  to: string;
  /** A period button clears the dates; typing a date switches to "custom". */
  onChange: (period: PeriodKey, from: string, to: string) => void;
  /** Export CSV button (phones show it beside the page title instead); left out where the page has its own export (Analytics). */
  onExport?: () => void;
  /** Tighter spacing on laptops (1280 - 1439 px) so both boxes stay on one line beside a longer title (Analytics). */
  compact?: boolean;
}) {
  const periods = (
    <div className="flex 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl p-1.5 gap-0.5 shadow-xs max-w-full max-sm:grid max-sm:w-full max-sm:grid-cols-3 flex-wrap">
      <span className="text-[9px] font-black text-black uppercase tracking-wider px-2 max-sm:text-center">Period:</span>
      {PERIOD_OPTIONS.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={period === key}
          onClick={() => onChange(key, "", "")}
          className={`px-2.5 ${compact ? "xl:max-[1439px]:px-1.5 xl:max-[1439px]:tracking-normal" : ""} py-1.5 max-sm:py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
            period === key ? "bg-[#002A9A] text-white shadow-sm" : "text-black hover:bg-black/5"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
  const dates = (
    <div className={`flex 2xl:flex-nowrap items-center bg-white border border-black/10 rounded-2xl py-2 gap-2 shadow-xs max-sm:w-full max-sm:justify-between max-sm:px-3.5 max-sm:py-2.5 flex-wrap px-2.5 ${compact ? "xl:max-[1439px]:gap-1.5" : ""}`}>
      <label className="flex items-center gap-1.5">
        <span className="text-[9px] font-black uppercase tracking-wider text-black">From:</span>
        <DateParts value={from} onChange={(v) => onChange("custom", v, to)} />
      </label>
      <label className="flex items-center gap-1.5">
        <span className="text-[9px] font-black uppercase tracking-wider text-black">To:</span>
        <DateParts value={to} onChange={(v) => onChange("custom", from, v)} />
      </label>
    </div>
  );

  return (
    <div className={`flex flex-wrap 2xl:flex-nowrap items-center gap-2 w-full xl:w-auto xl:justify-end ${compact ? "xl:shrink-0 xl:flex-nowrap" : ""}`}>
      {periods}
      {dates}

      {onExport && <ExportButton onClick={onExport} />}
    </div>
  );
}
